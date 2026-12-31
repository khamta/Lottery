import { beforeEach, describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";

import {
  AI_MODEL,
  AI_STRONG_MODEL,
  AiImageError,
  aiFailure,
  escalationReason,
  isAiRead,
  failureProvider,
  retryAfterMsOf,
  unusableModel,
  readSlipImage,
  slipTextOf,
} from "@/lottery/image-ai";
import { isSelectableModel, providerOf, resolveOcrModels } from "@/lottery/ai-models";
import {
  listOllamaVisionModels,
  ollamaModelAccess,
  resetOllamaAccess,
  OllamaError,
  resetOllamaModelList,
  type OllamaChatRequest,
  type OllamaClient,
} from "@/lottery/ollama";
import { parseTicket } from "@/lottery/parser";

/**
 * เทสต์ตัวอ่านรูปด้วย Claude — ไม่เรียก API จริง ใช้ client ปลอมที่ตอบข้อความตามที่กำหนด
 * ตอบตามลำดับคำขอ (คำขอเกินจำนวนคำตอบ = ตอบซ้ำคำตอบสุดท้าย) · Error = คำขอนั้นล้ม
 */
type FakeReply = { text: string; stop_reason?: string } | Error;

function fakeClient(...replies: FakeReply[]) {
  const requests: Array<Record<string, unknown>> = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          requests.push(params);
          const reply = replies[Math.min(requests.length, replies.length) - 1]!;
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
  return { client, requests };
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

describe("slipTextOf — ข้อความที่โมเดลตอบ → ข้อความโพย", () => {
  test("ตัด code fence และบรรทัดว่าง", () => {
    expect(slipTextOf("```\n612=5\n\n  652=5 \n```")).toBe("612=5\n652=5");
  });

  test("NONE = ไม่ใช่รูปโพย → ข้อความว่าง", () => {
    expect(slipTextOf("NONE")).toBe("");
    expect(slipTextOf(" none \n")).toBe("");
  });
});

describe("readSlipImage", () => {
  test("ส่งรูปเป็น base64 พร้อม prompt ที่ cache ไว้ แล้วคืนข้อความโพย", async () => {
    const { client, requests } = fakeClient({ text: "612=5\n652=5\nລວມ10000" });

    const read = await readSlipImage({ claude: client }, jpeg, "image/jpeg");

    expect(read).toEqual({ engine: "claude", model: AI_MODEL, text: "612=5\n652=5\nລວມ10000" });
    expect(isAiRead(read)).toBe(true);
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request.model).toBe(AI_MODEL);
    expect(request.system).toMatchObject([{ cache_control: { type: "ephemeral" } }]);
    expect(request.messages).toMatchObject([
      {
        role: "user",
        content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/4A==" } }, { type: "text" }],
      },
    ]);
  });

  test("ข้อความที่ได้ parser อ่านได้ทันที — ตัวที่ไม่แน่ใจ (?) ติดเป็น issue ให้คนตรวจ", async () => {
    const { client } = fakeClient({ text: "32=3*3\n2?=3*3\nລວມ12" });

    const { text } = await readSlipImage({ claude: client }, jpeg, "image/jpeg");
    const parsed = parseTicket(text, { lakMultiplier: 1000 });

    expect(parsed.bets.map((bet) => `${bet.number} ${bet.position} ${bet.amount}`)).toEqual(["32 TOP 3000", "32 BOTTOM 3000"]);
    expect(parsed.issues.map((issue) => issue.code)).toContain("BAD_NUMBER");
  });

  test("ชนิดรูปที่ API ไม่รับ → AiImageError (ไม่ต้องลองใหม่)", async () => {
    const { client, requests } = fakeClient({ text: "" });

    await expect(readSlipImage({ claude: client }, jpeg, "image/heic")).rejects.toBeInstanceOf(AiImageError);
    expect(requests).toHaveLength(0);
  });

  test("โมเดลปฏิเสธ / ข้อความยาวเกิน → AiImageError", async () => {
    await expect(readSlipImage({ claude: fakeClient({ text: "", stop_reason: "refusal" }).client }, jpeg, "image/jpeg")).rejects.toBeInstanceOf(
      AiImageError,
    );
    await expect(
      readSlipImage({ claude: fakeClient({ text: "612=5", stop_reason: "max_tokens" }).client }, jpeg, "image/jpeg"),
    ).rejects.toBeInstanceOf(AiImageError);
  });
});

describe.skipIf(!AI_STRONG_MODEL || AI_STRONG_MODEL === AI_MODEL)("readSlipImage — รุ่นถูกอ่านไม่ผ่าน → รุ่นแม่นอ่านซ้ำ", () => {
  const apiError = (status: number, type: string) =>
    Anthropic.APIError.generate(status, { type: "error", error: { type, message: type } }, type, new Headers());

  test("escalationReason — อ่านครบและยอดรวมตรง = ผ่าน", () => {
    expect(escalationReason("612=5\n652=5\nລວມ10000")).toBeNull();
    expect(escalationReason("2?=3*3")).toBe("BAD_NUMBER");
    expect(escalationReason("612=5\n652=5\nລວມ99000")).toBe("TOTAL_MISMATCH");
    expect(escalationReason("")).toBe("no slip found");
    const long = Array.from({ length: 30 }, (_, i) => `${10 + i}=5`).join("\n");
    expect(escalationReason(long)).toBe("long slip without total");
    expect(escalationReason(`${long}\nລວມ150`)).toBeNull();
  });

  test("มีตัวที่ไม่แน่ใจ (?) → รุ่นแม่นอ่านซ้ำ ใช้ผลของรุ่นแม่น เก็บผลรุ่นแรกไว้เทียบ", async () => {
    const { client, requests } = fakeClient({ text: "32=3*3\n2?=3*3" }, { text: "32=3*3\n29=3*3" });

    const read = await readSlipImage({ claude: client }, jpeg, "image/jpeg");

    expect(requests.map((request) => request.model)).toEqual([AI_MODEL, AI_STRONG_MODEL]);
    expect(read).toEqual({
      engine: "claude",
      model: AI_STRONG_MODEL,
      text: "32=3*3\n29=3*3",
      escalated: { model: AI_MODEL, reason: "BAD_NUMBER", text: "32=3*3\n2?=3*3" },
    });
  });

  test("onModel — แจ้งรุ่นก่อนเริ่มอ่านทุกรุ่น (หน้าโพยขึ้นว่ากำลังอ่านด้วยรุ่นไหน)", async () => {
    const { client } = fakeClient({ text: "2?=3*3" }, { text: "29=3*3" });
    const models: string[] = [];

    await readSlipImage({ claude: client }, jpeg, "image/jpeg", { onModel: (model) => models.push(model) });

    expect(models).toEqual([AI_MODEL, AI_STRONG_MODEL]);
  });

  test("คนสั่งอ่านด้วย AI (strong) → รุ่นแม่นอ่านเลยครั้งเดียว", async () => {
    const { client, requests } = fakeClient({ text: "2?=3*3" });

    await readSlipImage({ claude: client }, jpeg, "image/jpeg", { strong: true });

    expect(requests.map((request) => request.model)).toEqual([AI_STRONG_MODEL]);
  });

  test("รุ่นแรกข้อความยาวเกิน → รุ่นแม่นลองอีกที", async () => {
    const { client } = fakeClient({ text: "612=5", stop_reason: "max_tokens" }, { text: "612=5" });

    const read = await readSlipImage({ claude: client }, jpeg, "image/jpeg");

    expect(read).toMatchObject({ model: AI_STRONG_MODEL, text: "612=5", escalated: { model: AI_MODEL } });
  });

  test("รุ่นแม่นติดต่อไม่ได้ → ใช้ผลของรุ่นแรก (โพยรอตรวจตามเดิม)", async () => {
    const { client } = fakeClient({ text: "2?=3*3" }, new Anthropic.APIConnectionError({ message: "fetch failed" }));

    expect(await readSlipImage({ claude: client }, jpeg, "image/jpeg")).toEqual({ engine: "claude", model: AI_MODEL, text: "2?=3*3" });
  });

  test("รุ่นแม่นใช้ไม่ได้เพราะบัญชี/ชื่อรุ่นผิด → แจ้ง error ให้ worker พัก Claude", async () => {
    const { client } = fakeClient({ text: "2?=3*3" }, apiError(404, "not_found_error"));

    await expect(readSlipImage({ claude: client }, jpeg, "image/jpeg")).rejects.toBeInstanceOf(Anthropic.NotFoundError);
  });
});

describe("aiFailure — Claude อ่านไม่ได้แล้วรูปถัดไปจะใช้ Claude ต่อหรือพักไว้", () => {
  const apiError = (status: number, type: string, message = type) =>
    Anthropic.APIError.generate(status, { type: "error", error: { type, message } }, message, new Headers());

  test("เครดิตหมด / key ผิด / ชื่อรุ่นผิด → account (พักนาน ใช้บริการ OCR แทน)", () => {
    expect(aiFailure(apiError(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."))).toBe(
      "account",
    );
    expect(aiFailure(apiError(402, "billing_error"))).toBe("account");
    expect(aiFailure(apiError(401, "authentication_error"))).toBe("account");
    expect(aiFailure(apiError(404, "not_found_error"))).toBe("account");
  });

  test("429 → rate_limit (พักสั้นแบบ backoff) · ล่ม / ต่อเครือข่ายไม่ได้ → outage", () => {
    expect(aiFailure(apiError(429, "rate_limit_error"))).toBe("rate_limit");
    expect(aiFailure(apiError(529, "overloaded_error"))).toBe("outage");
    expect(aiFailure(new Anthropic.APIConnectionError({ message: "fetch failed" }))).toBe("outage");
    expect(aiFailure(new Error("socket hang up"))).toBe("outage");
  });

  test("retryAfterMsOf — อ่านค่า Retry-After จาก error ของ Claude และ Ollama", () => {
    const withRetry = Anthropic.APIError.generate(
      429,
      { type: "error", error: { type: "rate_limit_error", message: "rate limit" } },
      "rate limit",
      new Headers({ "retry-after": "7" }),
    );
    expect(retryAfterMsOf(withRetry)).toBe(7000);
    expect(retryAfterMsOf(new OllamaError("too many requests", 429, "gemma4:31b", 4500))).toBe(4500);
    expect(retryAfterMsOf(new Error("other"))).toBeUndefined();
  });

  test("รูปนี้รูปเดียวมีปัญหา → image (รูปถัดไปยังใช้ Claude)", () => {
    expect(aiFailure(apiError(400, "invalid_request_error", "image exceeds 5 MB maximum"))).toBe("image");
    expect(aiFailure(new AiImageError("model refused to read the image"))).toBe("image");
  });
});

describe("readSlipImage — รุ่นที่แม่หวยเลือกเอง (models)", () => {
  test("ใช้รุ่นที่เลือกแทนค่าเริ่มต้น ทั้งรุ่นแรกและรุ่นอ่านซ้ำ", async () => {
    const { client, requests } = fakeClient({ text: "2?=3*3" }, { text: "23=3*3" });

    const read = await readSlipImage({ claude: client }, jpeg, "image/jpeg", {
      models: { model: "claude-haiku-4-5-20251001", strongModel: "claude-sonnet-5-5" },
    });

    expect(requests.map((request) => request.model)).toEqual(["claude-haiku-4-5-20251001", "claude-sonnet-5-5"]);
    expect(read).toMatchObject({ model: "claude-sonnet-5-5", escalated: { model: "claude-haiku-4-5-20251001" } });
  });

  test("ไม่อ่านซ้ำ (strongModel ว่าง) → อ่านรุ่นเดียว แม้คนสั่งอ่านใหม่ (strong)", async () => {
    const { client, requests } = fakeClient({ text: "2?=3*3" });

    await readSlipImage({ claude: client }, jpeg, "image/jpeg", { strong: true, models: { model: "claude-opus-5-5", strongModel: "" } });

    expect(requests.map((request) => request.model)).toEqual(["claude-opus-5-5"]);
  });
});

describe("resolveOcrModels — ค่าที่แม่หวยเลือก → รุ่นที่ใช้อ่านจริง", () => {
  test("อัตโนมัติ (null) / ไม่มีแม่หวย = รุ่นถูกก่อน แล้วรุ่นแม่น (env)", () => {
    const auto = { model: AI_MODEL, strongModel: AI_STRONG_MODEL };
    expect(resolveOcrModels(null)).toEqual(auto);
    expect(resolveOcrModels({ ocrModel: null })).toEqual(auto);
  });

  test("เลือกรุ่นเอง = รุ่นนั้นรุ่นเดียว ไม่อ่านซ้ำ", () => {
    expect(resolveOcrModels({ ocrModel: "claude-opus-5-5" })).toEqual({ model: "claude-opus-5-5", strongModel: "" });
  });

  test("รุ่นที่เลิกให้เลือกแล้ว → อัตโนมัติ (ตรงกับที่หน้าแม่หวยแสดง)", () => {
    expect(resolveOcrModels({ ocrModel: "claude-old-1" })).toEqual({
      model: AI_MODEL,
      strongModel: AI_STRONG_MODEL,
    });
  });
});

/** Ollama ปลอม — ตอบตามลำดับคำขอเหมือน fakeClient · Error = คำขอนั้นล้ม */
type FakeOllamaReply = { text: string; done_reason?: string } | Error;

function fakeOllama(...replies: FakeOllamaReply[]) {
  const requests: OllamaChatRequest[] = [];
  const client: OllamaClient = {
    async chat(request) {
      requests.push(request);
      const reply = replies[Math.min(requests.length, replies.length) - 1]!;
      if (reply instanceof Error) throw reply;
      return { model: request.model, message: { role: "assistant", content: reply.text }, done_reason: reply.done_reason ?? "stop" };
    },
  };
  return { client, requests };
}

describe("readSlipImage — Ollama Cloud", () => {
  const ollamaOnly = { model: "gemma4:31b", strongModel: "" };

  test("providerOf — รุ่นในรายการตามที่กำหนด · รุ่นนอกรายการดูจากชื่อ", () => {
    expect(providerOf("claude-opus-5-5")).toBe("claude");
    expect(providerOf("gemma4:31b")).toBe("ollama");
    expect(providerOf("claude-new-9")).toBe("claude");
    expect(providerOf("qwen3-vl:235b")).toBe("ollama");
  });

  test("ส่ง prompt + รูป base64 ไปที่ Ollama แล้วคืนข้อความโพย (engine = ollama)", async () => {
    const { client, requests } = fakeOllama({ text: "```\n612=5\nລວມ5000\n```" });

    const read = await readSlipImage({ ollama: client }, jpeg, "image/jpeg", { models: ollamaOnly });

    expect(read).toEqual({ engine: "ollama", model: "gemma4:31b", text: "612=5\nລວມ5000" });
    expect(isAiRead(read)).toBe(true);
    expect(requests[0]).toMatchObject({
      model: "gemma4:31b",
      stream: false,
      messages: [{ role: "system" }, { role: "user", images: ["/9j/4A=="] }],
    });
  });

  test("ข้อความยาวเกิน (done_reason = length) → AiImageError", async () => {
    const { client } = fakeOllama({ text: "612=5", done_reason: "length" });

    await expect(readSlipImage({ ollama: client }, jpeg, "image/jpeg", { models: ollamaOnly })).rejects.toBeInstanceOf(AiImageError);
  });

  test("ไม่ได้ตั้ง OLLAMA_API_KEY → AiImageError (รูปนี้ให้คนดู)", async () => {
    await expect(readSlipImage({}, jpeg, "image/jpeg", { models: ollamaOnly })).rejects.toBeInstanceOf(AiImageError);
  });

  test("ผสมผู้ให้บริการ: Ollama อ่านก่อน อ่านไม่ผ่าน → Claude อ่านซ้ำ", async () => {
    const ollama = fakeOllama({ text: "2?=3*3" });
    const claude = fakeClient({ text: "29=3*3" });

    const read = await readSlipImage({ claude: claude.client, ollama: ollama.client }, jpeg, "image/jpeg", {
      models: { model: "gemma4:31b", strongModel: "claude-opus-5-5" },
    });

    expect(read).toEqual({
      engine: "claude",
      model: "claude-opus-5-5",
      text: "29=3*3",
      escalated: { model: "gemma4:31b", reason: "BAD_NUMBER", text: "2?=3*3" },
    });
  });

  test("ผสมผู้ให้บริการ: Ollama อ่านผ่าน → ไม่เรียก Claude", async () => {
    const ollama = fakeOllama({ text: "612=5\nລວມ5000" });
    const claude = fakeClient({ text: "x" });

    await readSlipImage({ claude: claude.client, ollama: ollama.client }, jpeg, "image/jpeg", {
      models: { model: "gemma4:31b", strongModel: "claude-opus-5-5" },
    });

    expect(claude.requests).toHaveLength(0);
  });
});

describe("readSlipImage — Ollama สองบัญชี (ฟรี + เสียเงิน)", () => {
  const twoModels = { model: "gemma4:31b", strongModel: "kimi-k3" };

  test("บัญชีฟรีอ่านผ่าน → ไม่เรียกบัญชีเสียเงิน", async () => {
    const free = fakeOllama({ text: "612=5\nລວມ5000" });
    const paid = fakeOllama({ text: "x" });

    const read = await readSlipImage({ ollama: paid.client, ollamaFree: free.client }, jpeg, "image/jpeg", {
      models: twoModels,
    });

    expect(read).toEqual({ engine: "ollama", model: "gemma4:31b", text: "612=5\nລວມ5000", free: true });
    expect(paid.requests).toHaveLength(0);
  });

  test("บัญชีฟรีอ่านไม่ผ่าน (รูปไม่ชัด) → รุ่นอ่านซ้ำใช้บัญชีเสียเงิน", async () => {
    const free = fakeOllama({ text: "2?=3*3" });
    const paid = fakeOllama({ text: "29=3*3" });

    const read = await readSlipImage({ ollama: paid.client, ollamaFree: free.client }, jpeg, "image/jpeg", {
      models: twoModels,
    });

    expect(read).toEqual({
      engine: "ollama",
      model: "kimi-k3",
      text: "29=3*3",
      escalated: { model: "gemma4:31b", reason: "BAD_NUMBER", text: "2?=3*3" },
    });
    expect(free.requests).toHaveLength(1);
    expect(paid.requests.map((request) => request.model)).toEqual(["kimi-k3"]);
  });

  test("โควตาบัญชีฟรีหมด → บัญชีเสียเงินอ่านรอบแรกแทน และแจ้ง onFreeFailure", async () => {
    const free = fakeOllama(new OllamaError("you have reached your usage limit", 429, "gemma4:31b"));
    const paid = fakeOllama({ text: "612=5\nລວມ5000" });
    const failures: OllamaError[] = [];

    const read = await readSlipImage({ ollama: paid.client, ollamaFree: free.client }, jpeg, "image/jpeg", {
      models: twoModels,
      onFreeFailure: (error) => failures.push(error),
    });

    expect(read).toEqual({ engine: "ollama", model: "gemma4:31b", text: "612=5\nລວມ5000" });
    expect(paid.requests.map((request) => request.model)).toEqual(["gemma4:31b"]);
    expect(failures).toHaveLength(1);
  });

  test("รูปเสีย (400) ในบัญชีฟรี → ไม่ลองบัญชีเสียเงินซ้ำ", async () => {
    const free = fakeOllama(new OllamaError("invalid image", 400, "gemma4:31b"));
    const paid = fakeOllama({ text: "x" });

    await expect(
      readSlipImage({ ollama: paid.client, ollamaFree: free.client }, jpeg, "image/jpeg", {
        models: { model: "gemma4:31b", strongModel: "" },
      }),
    ).rejects.toBeInstanceOf(OllamaError);
    expect(paid.requests).toHaveLength(0);
  });

  test("คนสั่งอ่านใหม่ (strong) → บัญชีเสียเงินเลย", async () => {
    const free = fakeOllama({ text: "x" });
    const paid = fakeOllama({ text: "612=5" });

    await readSlipImage({ ollama: paid.client, ollamaFree: free.client }, jpeg, "image/jpeg", {
      strong: true,
      models: { model: "gemma4:31b", strongModel: "" },
    });

    expect(free.requests).toHaveLength(0);
    expect(paid.requests).toHaveLength(1);
  });
});

describe("aiFailure / failureProvider — Ollama", () => {
  test("key ผิด / เครดิตหมด / ชื่อรุ่นผิด → account", () => {
    expect(aiFailure(new OllamaError("unauthorized", 401))).toBe("account");
    expect(aiFailure(new OllamaError("not found", 404))).toBe("account");
    expect(aiFailure(new OllamaError("you have run out of usage credits", 429))).toBe("account");
  });

  test("429 → rate_limit · ล่ม / ต่อไม่ได้ → outage · รูปเสีย → image", () => {
    expect(aiFailure(new OllamaError("too many requests", 429))).toBe("rate_limit");
    expect(aiFailure(new OllamaError("bad gateway", 502))).toBe("outage");
    expect(aiFailure(new OllamaError("fetch failed"))).toBe("outage");
    expect(aiFailure(new OllamaError("invalid image", 400))).toBe("image");
  });

  test("หลายบัญชี: บัญชีแรกติด 429 → สลับไปบัญชีถัดไปทันที และแจ้ง lifecycle callbacks ครบ", async () => {
    const first = fakeOllama(new OllamaError("too many requests", 429, "gemma4:31b", 5000));
    const second = fakeOllama({ text: "612=5\nລວມ5000" });
    const events: string[] = [];

    const read = await readSlipImage(
      {
        accounts: [
          { id: "acc-1", name: "Ollama 1", provider: "ollama", ollama: first.client },
          { id: "acc-2", name: "Ollama 2", provider: "ollama", ollama: second.client },
        ],
      },
      jpeg,
      "image/jpeg",
      {
        models: { model: "gemma4:31b", strongModel: "" },
        onAccountStart: (acc) => events.push(`start:${acc.id}`),
        onAccountEnd: (acc) => events.push(`end:${acc.id}`),
        onAccountSuccess: (acc) => events.push(`ok:${acc.id}`),
        onAccountFailure: (acc, _err, failure) => events.push(`fail:${acc.id}:${failure}`),
      },
    );

    expect(read).toEqual({ engine: "ollama", model: "gemma4:31b", text: "612=5\nລວມ5000", account: "Ollama 2" });
    expect(events).toEqual(["start:acc-1", "fail:acc-1:rate_limit", "end:acc-1", "start:acc-2", "ok:acc-2", "end:acc-2"]);
  });

  test("รุ่นไม่อยู่ในแผน / ชื่อรุ่นผิด → พักเฉพาะรุ่นนั้น · key ผิด / เครดิตหมด → พักทั้ง Ollama", () => {
    const notInPlan = new OllamaError("this model is not included in your free usage, add usage credits", 402, "kimi-k3");
    expect(aiFailure(notInPlan)).toBe("account");
    expect(unusableModel(notInPlan)).toBe("kimi-k3");
    expect(unusableModel(new OllamaError("model not found", 404, "nope:1b"))).toBe("nope:1b");
    expect(unusableModel(new OllamaError("unauthorized", 401, "gemma4:31b"))).toBeNull();
    expect(unusableModel(new OllamaError("you have run out of usage credits", 429, "gemma4:31b"))).toBeNull();
  });

  test("บอกว่าความผิดพลาดมาจากผู้ให้บริการไหน (worker พักเฉพาะรายนั้น)", () => {
    expect(failureProvider(new OllamaError("x", 401))).toBe("ollama");
    expect(failureProvider(new Anthropic.APIConnectionError({ message: "x" }))).toBe("claude");
    expect(failureProvider(new AiImageError("x"))).toBeNull();
  });
});

describe("resolveOcrModels — รุ่นหลัก + รุ่นอ่านซ้ำที่แม่หวยเลือก", () => {
  test("เลือกรุ่นหลักและรุ่นอ่านซ้ำ (ข้ามผู้ให้บริการได้)", () => {
    expect(resolveOcrModels({ ocrModel: "gemma4:31b", ocrStrongModel: "claude-opus-5-5" })).toEqual({
      model: "gemma4:31b",
      strongModel: "claude-opus-5-5",
    });
  });

  test("รุ่นอ่านซ้ำเป็นรุ่นเดียวกับรุ่นหลัก / เลิกให้เลือกแล้ว → ไม่อ่านซ้ำ", () => {
    expect(resolveOcrModels({ ocrModel: "gemma4:31b", ocrStrongModel: "gemma4:31b" })).toEqual({ model: "gemma4:31b", strongModel: "" });
    expect(resolveOcrModels({ ocrModel: "gemma4:31b", ocrStrongModel: "claude-old-1" })).toEqual({ model: "gemma4:31b", strongModel: "" });
  });
});

describe("isSelectableModel — รุ่นที่แม่หวยเลือกได้", () => {
  test("Claude ต้องอยู่ในรายการ · Ollama รับทุกชื่อที่ถูกรูปแบบ", () => {
    expect(isSelectableModel("claude-opus-5-5")).toBe(true);
    expect(isSelectableModel("claude-old-1")).toBe(false);
    expect(isSelectableModel("qwen3-vl:235b")).toBe(true);
    expect(isSelectableModel("kimi-k3")).toBe(true);
    expect(isSelectableModel("bad name!")).toBe(false);
    expect(isSelectableModel("")).toBe(false);
  });
});

describe("listOllamaVisionModels — รายการรุ่นสดจาก Ollama Cloud", () => {
  beforeEach(() => resetOllamaModelList());

  /** Ollama ปลอม: /api/tags คืนชื่อรุ่น · /api/show คืนความสามารถตาม map */
  function fakeFetch(capabilities: Record<string, string[]>, { down = false } = {}) {
    const calls: string[] = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (down) throw new Error("fetch failed");
      if (path === "/api/tags") return Response.json({ models: Object.keys(capabilities).map((name) => ({ name })) });
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      return Response.json({ capabilities: capabilities[model] });
    }) as typeof fetch;
    return { fetchFn, calls };
  }

  test("เลือกเฉพาะรุ่นที่อ่านรูปได้ (vision) เรียงตามชื่อ", async () => {
    const { fetchFn } = fakeFetch({
      "kimi-k3": ["completion", "vision"],
      "gpt-oss:120b": ["completion", "tools"],
      "gemma4:31b": ["completion", "vision"],
    });

    expect(await listOllamaVisionModels(["fallback"], { fetchFn })).toEqual(["gemma4:31b", "kimi-k3"]);
  });

  test("เก็บไว้ใช้ซ้ำ ไม่ดึงใหม่ทุกครั้งที่เปิดหน้า", async () => {
    const { fetchFn, calls } = fakeFetch({ "gemma4:31b": ["vision"] });

    await listOllamaVisionModels([], { fetchFn, now: 0 });
    await listOllamaVisionModels([], { fetchFn, now: 1000 });

    expect(calls.filter((path) => path === "/api/tags")).toHaveLength(1);
  });

  test("ดึงไม่ได้ → ใช้รายการที่รู้จักแทน", async () => {
    const { fetchFn } = fakeFetch({}, { down: true });

    expect(await listOllamaVisionModels(["gemma4:31b"], { fetchFn })).toEqual(["gemma4:31b"]);
  });
});

describe("ollamaModelAccess — รุ่นไหนใช้ได้กับแผนของ key (ป้ายในหน้าแม่หวย)", () => {
  beforeEach(() => resetOllamaAccess());

  /** /api/chat ตอบตามสถานะที่กำหนดต่อรุ่น · ตัวเลขในอาร์เรย์ = ตอบตามลำดับครั้งที่เรียก */
  function chatFetch(statuses: Record<string, number[]>) {
    const calls: string[] = [];
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      calls.push(model);
      const list = statuses[model]!;
      const status = list[Math.min(calls.filter((name) => name === model).length, list.length) - 1]!;
      return new Response("{}", { status });
    }) as typeof fetch;
    return { fetchFn, calls };
  }

  test("200 = ใช้ได้ · 402 = ต้องเติมเครดิต · 403 = ยังไม่เปิด · ล่ม = ไม่รู้ (ไม่ใส่)", async () => {
    const { fetchFn } = chatFetch({ "gemma4:31b": [200], "kimi-k3": [402], "mistral-large-4": [403], "glm-5.3-flash": [500] });

    const access = await ollamaModelAccess("key", ["gemma4:31b", "kimi-k3", "mistral-large-4", "glm-5.3-flash"], { fetchFn });

    expect(access).toEqual({ "gemma4:31b": "ok", "kimi-k3": "credits", "mistral-large-4": "unavailable" });
  });

  test("คำขอพร้อมกันเกินแผน (429) → รอแล้วลองใหม่", async () => {
    const { fetchFn, calls } = chatFetch({ "minimax-m3": [429, 200] });

    expect(await ollamaModelAccess("key", ["minimax-m3"], { fetchFn })).toEqual({ "minimax-m3": "ok" });
    expect(calls).toHaveLength(2);
  });

  test("ไม่มี key → ไม่เช็ก · เช็กแล้วเก็บผลไว้ ไม่เรียกซ้ำ", async () => {
    const { fetchFn, calls } = chatFetch({ "gemma4:31b": [200] });

    expect(await ollamaModelAccess(undefined, ["gemma4:31b"], { fetchFn })).toEqual({});
    await ollamaModelAccess("key", ["gemma4:31b"], { fetchFn, now: 0 });
    await ollamaModelAccess("key", ["gemma4:31b"], { fetchFn, now: 1000 });
    expect(calls).toHaveLength(1);
  });
});
