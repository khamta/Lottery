import { describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";

import {
  maskApiKey,
  ocrStrongAccountColumn,
  ocrStrongModelColumn,
  resolveOcrModels,
} from "@/lottery/ai-models";
import { orderedAccounts, readSlipImage, type AiAccountClient } from "@/lottery/image-ai";
import { OllamaError, type OllamaClient } from "@/lottery/ollama";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

type FakeReply = { text: string; stop_reason?: string } | Error;

function fakeClaudeAccount(id: string, name: string, ...replies: FakeReply[]) {
  const calls: string[] = [];
  const claude = {
    beta: {
      messages: {
        stream(params: { model: string }) {
          calls.push(params.model);
          const reply = replies[Math.min(calls.length, replies.length) - 1]!;
          return {
            finalMessage: async () => {
              if (reply instanceof Error) throw reply;
              return {
                model: params.model,
                stop_reason: reply.stop_reason ?? "end_turn",
                content: [{ type: "text", text: reply.text }],
              };
            },
          };
        },
      },
    },
  } as unknown as Anthropic;
  const account: AiAccountClient = { id, name, provider: "claude", claude };
  return { account, calls };
}

function fakeOllamaAccount(id: string, name: string, ...replies: FakeReply[]) {
  const calls: string[] = [];
  const ollama: OllamaClient = {
    async chat(request) {
      calls.push(request.model);
      const reply = replies[Math.min(calls.length, replies.length) - 1]!;
      if (reply instanceof Error) throw reply;
      return { model: request.model, message: { role: "assistant", content: reply.text }, done_reason: "stop" };
    },
  };
  const account: AiAccountClient = { id, name, provider: "ollama", ollama };
  return { account, calls };
}

const claudeBillingError = () =>
  new Anthropic.APIError(
    400,
    { error: { type: "billing_error", message: "Your credit balance is too low" } },
    "Your credit balance is too low",
    new Headers(),
  );

describe("maskApiKey & resolveOcrModels (รองรับหลายบัญชี)", () => {
  test("maskApiKey ปิดบัง key ทุกระดับความยาว", () => {
    expect(maskApiKey("sk-ant-api03-abcdef1234567890")).toBe("sk-ant-…7890");
    expect(maskApiKey("ollama123456")).toBe("••••3456");
    expect(maskApiKey("short")).toBe("••••");
  });

  test("รุ่นเดียวกันแต่คนละบัญชี → เก็บเป็นรุ่นอ่านซ้ำได้ · รุ่นเดียวกันบัญชีเดียวกัน → ไม่อ่านซ้ำ", () => {
    expect(ocrStrongModelColumn("gemma4:31b", "gemma4:31b", "acc-2", "acc-1")).toBe("gemma4:31b");
    expect(ocrStrongAccountColumn("acc-2", "gemma4:31b", "gemma4:31b", "acc-1")).toBe("acc-2");

    expect(ocrStrongModelColumn("gemma4:31b", "gemma4:31b", "acc-1", "acc-1")).toBeNull();
    expect(ocrStrongAccountColumn("acc-1", "gemma4:31b", "gemma4:31b", "acc-1")).toBeNull();

    expect(
      resolveOcrModels({
        ocrModel: "gemma4:31b",
        ocrAccountId: "acc-1",
        ocrStrongModel: "gemma4:31b",
        ocrStrongAccountId: "acc-2",
      }),
    ).toEqual({
      model: "gemma4:31b",
      strongModel: "gemma4:31b",
      accountId: "acc-1",
      strongAccountId: "acc-2",
    });
  });

  test("orderedAccounts เอาบัญชีที่ระบุขึ้นก่อน แล้วตามด้วยบัญชีอื่นของผู้ให้บริการเดียวกันตามลำดับ", () => {
    const a1 = fakeClaudeAccount("c1", "Claude 1", { text: "12=5" }).account;
    const a2 = fakeClaudeAccount("c2", "Claude 2", { text: "12=5" }).account;
    const a3 = fakeClaudeAccount("c3", "Claude 3", { text: "12=5" }).account;
    const o1 = fakeOllamaAccount("o1", "Ollama 1", { text: "12=5" }).account;

    expect(orderedAccounts([a1, o1, a2, a3], "claude", "c2").map((a) => a.id)).toEqual(["c2", "c1", "c3"]);
    expect(orderedAccounts([a1, o1, a2, a3], "claude", null).map((a) => a.id)).toEqual(["c1", "c2", "c3"]);
  });
});

describe("readSlipImage — เลือกบัญชีแยกหลัก/อ่านซ้ำ และสลับบัญชีอัตโนมัติเมื่อเครดิตหมด", () => {
  test("บัญชี 1 อ่านรอบแรกไม่ผ่าน → บัญชี 2 อ่านซ้ำ (แม้คนละผู้ให้บริการหรือรุ่นเดียวกัน)", async () => {
    const acc1 = fakeOllamaAccount("o1", "Ollama ฟรี", { text: "32=5\n2?=5" });
    const acc2 = fakeClaudeAccount("c2", "Claude บัญชี 2", { text: "32=5\n25=5\nລວມ10" });

    const read = await readSlipImage(
      { accounts: [acc1.account, acc2.account] },
      jpeg,
      "image/jpeg",
      {
        models: {
          model: "gemma4:31b",
          accountId: "o1",
          strongModel: "claude-opus-5-5",
          strongAccountId: "c2",
        },
      },
    );

    expect(acc1.calls).toEqual(["gemma4:31b"]);
    expect(acc2.calls).toEqual(["claude-opus-5-5"]);
    expect(read.model).toBe("claude-opus-5-5");
    expect(read.account).toBe("Claude บัญชี 2");
    expect(read.escalated).toMatchObject({ model: "gemma4:31b", account: "Ollama ฟรี" });
  });

  test("รุ่นเดียวกันคนละบัญชี: บัญชี A อ่านรอบแรกไม่ผ่าน → บัญชี B อ่านซ้ำ", async () => {
    const accA = fakeClaudeAccount("c1", "Claude A", { text: "12=5\n3?=5" });
    const accB = fakeClaudeAccount("c2", "Claude B", { text: "12=5\n34=5" });

    const read = await readSlipImage(
      { accounts: [accA.account, accB.account] },
      jpeg,
      "image/jpeg",
      {
        models: {
          model: "claude-sonnet-5-5",
          accountId: "c1",
          strongModel: "claude-sonnet-5-5",
          strongAccountId: "c2",
        },
      },
    );

    expect(accA.calls).toEqual(["claude-sonnet-5-5"]);
    expect(accB.calls).toEqual(["claude-sonnet-5-5"]);
    expect(read.account).toBe("Claude B");
    expect(read.escalated?.account).toBe("Claude A");
  });

  test("บัญชีหลักเครดิตหมด (billing_error) → สลับไปบัญชีถัดไปที่มีเครดิตอัตโนมัติในรูปเดียวกัน", async () => {
    const emptyAcc = fakeClaudeAccount("c1", "Claude หมดเงิน", claudeBillingError());
    const fundedAcc = fakeClaudeAccount("c2", "Claude มีเงิน", { text: "612=5\nລວມ5" });
    const failed: Array<{ id: string; failure: string }> = [];

    const read = await readSlipImage(
      { accounts: [emptyAcc.account, fundedAcc.account] },
      jpeg,
      "image/jpeg",
      {
        models: { model: "claude-sonnet-5-5", strongModel: "", accountId: "c1" },
        onAccountFailure: (account, _err, failure) => failed.push({ id: account.id, failure }),
      },
    );

    expect(emptyAcc.calls).toEqual(["claude-sonnet-5-5"]);
    expect(fundedAcc.calls).toEqual(["claude-sonnet-5-5"]);
    expect(failed).toEqual([{ id: "c1", failure: "account" }]);
    expect(read).toMatchObject({ engine: "claude", model: "claude-sonnet-5-5", account: "Claude มีเงิน", text: "612=5\nລວມ5" });
  });

  test("Ollama บัญชี 1 โควตาหมด (402) + บัญชี 2 ติด rate limit (429) → สลับไปบัญชี 3 สำเร็จ", async () => {
    const o1 = fakeOllamaAccount("o1", "Ollama 1", new OllamaError("quota exceeded", 402, "gemma4:31b"));
    const o2 = fakeOllamaAccount("o2", "Ollama 2", new OllamaError("rate limit", 429, "gemma4:31b"));
    const o3 = fakeOllamaAccount("o3", "Ollama 3", { text: "45=10\nລວມ10" });
    const failed: Array<{ id: string; failure: string }> = [];

    const read = await readSlipImage(
      { accounts: [o1.account, o2.account, o3.account] },
      jpeg,
      "image/jpeg",
      {
        models: { model: "gemma4:31b", strongModel: "", accountId: "o1" },
        onAccountFailure: (account, _err, failure) => failed.push({ id: account.id, failure }),
      },
    );

    expect(failed).toEqual([
      { id: "o1", failure: "account" },
      { id: "o2", failure: "rate_limit" },
    ]);
    expect(read.account).toBe("Ollama 3");
    expect(read.text).toBe("45=10\nລວມ10");
  });

  test("ทุกบัญชีเครดิตหมดหมดเลย → โยน error ออกไปให้ worker พักคิว", async () => {
    const c1 = fakeClaudeAccount("c1", "Claude 1", claudeBillingError());
    const c2 = fakeClaudeAccount("c2", "Claude 2", claudeBillingError());
    const failed: string[] = [];

    await expect(
      readSlipImage({ accounts: [c1.account, c2.account] }, jpeg, "image/jpeg", {
        models: { model: "claude-sonnet-5-5", strongModel: "" },
        onAccountFailure: (account) => failed.push(account.id),
      }),
    ).rejects.toThrow("credit balance");

    expect(failed).toEqual(["c1", "c2"]);
  });
});
