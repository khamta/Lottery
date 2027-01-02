import { describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";

import {
  captureTrainingSample,
  computeSlipAccuracy,
  formatTrainingJsonl,
  loadFewShotExamples,
  rankFewShotCandidates,
  type FewShotCandidate,
} from "@/lottery/ai-training";
import { AI_MODEL, readSlipImage, SLIP_PROMPT } from "@/lottery/image-ai";
import type { OllamaChatRequest, OllamaClient } from "@/lottery/ollama";
import {
  deleteTrainingSampleSchema,
  deleteTrainingSamplesSchema,
  toggleTrainingSampleSchema,
  updateTrainingSampleSchema,
} from "@/lib/validations/ai-training";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

describe("computeSlipAccuracy", () => {
  test("ตรงทุกบรรทัด (แม้ช่องว่าง/บรรทัดว่างต่างกัน) = wasCorrected: false, accuracy: 100", () => {
    expect(computeSlipAccuracy(" 612=5 \n\n 652=5 ", "612=5\n652=5")).toEqual({
      wasCorrected: false,
      accuracy: 100,
    });
  });

  test("AI อ่านพลาดบางบรรทัด = wasCorrected: true และคำนวณความแม่นยำตามสัดส่วนบรรทัดที่ตรง", () => {
    const result = computeSlipAccuracy("612=5\n65?=5\n12=5\n52=5", "612=5\n652=5\n12=5\n52=5");
    expect(result).toEqual({ wasCorrected: true, accuracy: 75 });
  });

  test("AI อ่านไม่ได้เลย (ว่าง) = wasCorrected: true, accuracy: 0", () => {
    expect(computeSlipAccuracy("", "612=5\n652=5")).toEqual({ wasCorrected: true, accuracy: 0 });
  });
});

describe("rankFewShotCandidates", () => {
  const baseDate = new Date("2027-01-01T10:00:00Z");
  const make = (over: Partial<FewShotCandidate> & { id: string }): FewShotCandidate => ({
    ticketId: `t-${over.id}`,
    customerId: null,
    senderId: null,
    groupId: null,
    imagePath: `tickets/2027-01/${over.id}.jpg`,
    mimeType: "image/jpeg",
    groundTruth: "12=5",
    wasCorrected: false,
    note: null,
    updatedAt: baseDate,
    ...over,
  });

  test("ให้ความสำคัญกับลูกค้า/คนส่งเดียวกันก่อน ตามด้วยกลุ่มเดียวกัน และตัวอย่างที่คนเคยแก้/มีหมายเหตุ", () => {
    const candidates = [
      make({ id: "other-exact" }),
      make({ id: "other-corrected", wasCorrected: true }),
      make({ id: "same-group", groupId: "g1" }),
      make({ id: "same-sender", senderId: "s1", wasCorrected: false }),
      make({ id: "same-customer-corrected", customerId: "c1", wasCorrected: true }),
      make({ id: "self", ticketId: "t-current", customerId: "c1", senderId: "s1", groupId: "g1", wasCorrected: true }),
    ];

    const ranked = rankFewShotCandidates(candidates, {
      customerId: "c1",
      senderId: "s1",
      groupId: "g1",
      excludeTicketId: "t-current",
    });

    expect(ranked.map((r) => r.id)).toEqual([
      "same-customer-corrected",
      "same-sender",
      "same-group",
      "other-corrected",
      "other-exact",
    ]);
  });
});

describe("loadFewShotExamples", () => {
  test("ข้ามตัวอย่างที่ไฟล์รูปหายไปและดึงตัวถัดไปจนครบ limit", async () => {
    const db = {
      aiTrainingSample: {
        findMany: async () => [
          {
            id: "missing",
            ticketId: "t1",
            customerId: "c1",
            senderId: null,
            groupId: null,
            imagePath: "tickets/missing.jpg",
            mimeType: "image/jpeg",
            groundTruth: "11=5",
            wasCorrected: true,
            note: "note 1",
            updatedAt: new Date("2027-01-02T00:00:00Z"),
          },
          {
            id: "ok",
            ticketId: "t2",
            customerId: "c1",
            senderId: null,
            groupId: null,
            imagePath: "tickets/ok.jpg",
            mimeType: "image/jpeg",
            groundTruth: "22=10",
            wasCorrected: true,
            note: "1 has hook",
            updatedAt: new Date("2027-01-01T00:00:00Z"),
          },
        ],
      },
    } as unknown as Parameters<typeof loadFewShotExamples>[0];

    const examples = await loadFewShotExamples(
      db,
      { dealerId: "d1", customerId: "c1" },
      {
        limit: 1,
        readImage: async (path) => (path === "tickets/ok.jpg" ? jpeg : null),
      },
    );

    expect(examples).toHaveLength(1);
    expect(examples[0]).toEqual({
      data: jpeg,
      mimeType: "image/jpeg",
      groundTruth: "22=10",
      note: "1 has hook",
    });
  });
});

describe("captureTrainingSample", () => {
  test("ข้ามโพยที่ยังไม่ CONFIRMED หรือไม่มีรูป", async () => {
    let called = false;
    const tx = {
      aiTrainingSample: {
        upsert: async () => {
          called = true;
        },
      },
      customer: { findUnique: async () => null },
    } as unknown as Parameters<typeof captureTrainingSample>[0];

    expect(
      await captureTrainingSample(tx, {
        dealerId: "d1",
        ticketId: "t1",
        status: "REVIEW",
        rawText: "12=5",
        groupId: null,
        customerId: null,
        senderId: null,
        senderName: "A",
        image: { path: "tickets/a.jpg", mimeType: "image/jpeg", ocrText: "1?=5", ocrReader: AI_MODEL },
      }),
    ).toBe(false);
    expect(called).toBe(false);
  });

  test("บันทึก upsert เมื่อโพยมีรูปและสถานะเป็น CONFIRMED", async () => {
    let captured: Record<string, unknown> | null = null;
    const tx = {
      aiTrainingSample: {
        upsert: async (args: Record<string, unknown>) => {
          captured = args;
        },
      },
      customer: { findUnique: async () => ({ name: "Somchai" }) },
    } as unknown as Parameters<typeof captureTrainingSample>[0];

    const saved = await captureTrainingSample(tx, {
      dealerId: "d1",
      ticketId: "t1",
      status: "CONFIRMED",
      rawText: "12=5\n34=10",
      groupId: "g1",
      customerId: "c1",
      senderId: "s1",
      senderName: null,
      image: { path: "tickets/a.jpg", mimeType: "image/jpeg", ocrText: "12=5\n3?=10", ocrReader: AI_MODEL },
    });

    expect(saved).toBe(true);
    expect(captured).toMatchObject({
      where: { ticketId: "t1" },
      create: {
        dealerId: "d1",
        ticketId: "t1",
        senderName: "Somchai",
        aiText: "12=5\n3?=10",
        groundTruth: "12=5\n34=10",
        wasCorrected: true,
        accuracy: 50,
        useInPrompt: true,
      },
    });
  });
});

describe("readSlipImage with Few-Shot examples", () => {
  test("Claude: ส่งตัวอย่างเป็น multi-turn user(image+note) → assistant(groundTruth) ก่อนรูปจริง และคืน trainedWith", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const client = {
      beta: {
        messages: {
          stream(params: Record<string, unknown>) {
            requests.push(params);
            return {
              finalMessage: async () => ({
                model: params.model,
                stop_reason: "end_turn",
                content: [{ type: "text", text: "77=20" }],
              }),
            };
          },
        },
      },
    } as unknown as Anthropic;

    const read = await readSlipImage({ claude: client }, jpeg, "image/jpeg", {
      examples: [{ data: jpeg, mimeType: "image/jpeg", groundTruth: "12=5", note: "1 has hook" }],
    });

    expect(read).toEqual({ engine: "claude", model: AI_MODEL, text: "77=20", trainedWith: 1 });
    const messages = requests[0]!.messages as Array<{ role: string; content: unknown }>;
    expect(messages).toHaveLength(3);
    expect(messages[0]!.role).toBe("user");
    expect(messages[1]).toEqual({ role: "assistant", content: "12=5" });
    expect(messages[2]!.role).toBe("user");
  });

  test("Ollama: ส่งตัวอย่างเป็น multi-turn พร้อม images และคืน trainedWith", async () => {
    const requests: OllamaChatRequest[] = [];
    const ollama: OllamaClient = {
      async chat(request) {
        requests.push(request);
        return { model: request.model, message: { role: "assistant", content: "88=10" }, done_reason: "stop" };
      },
    };

    const read = await readSlipImage({ ollama }, jpeg, "image/jpeg", {
      models: { model: "gemma4:31b", strongModel: "" },
      examples: [{ data: jpeg, mimeType: "image/jpeg", groundTruth: "99=5" }],
    });

    expect(read).toEqual({ engine: "ollama", model: "gemma4:31b", text: "88=10", trainedWith: 1 });
    expect(requests[0]!.messages).toHaveLength(4); // system + example user + example assistant + target user
    expect(requests[0]!.messages[1]!.role).toBe("user");
    expect(requests[0]!.messages[1]!.images).toHaveLength(1);
    expect(requests[0]!.messages[2]).toEqual({ role: "assistant", content: "99=5" });
    expect(requests[0]!.messages[3]!.role).toBe("user");
  });
});

describe("formatTrainingJsonl", () => {
  const sample = {
    id: "s1",
    imagePath: "tickets/2027-01/a.jpg",
    mimeType: "image/jpeg",
    aiText: "1?=5",
    aiModel: "claude-sonnet-5-5",
    groundTruth: "12=5",
    wasCorrected: true,
    accuracy: 0,
    note: "digit 2 looks curved",
    senderName: "Kham",
    createdAt: "2027-01-01T00:00:00.000Z",
  };

  test("messages format มี system prompt, user image+note, assistant groundTruth", () => {
    const line = JSON.parse(formatTrainingJsonl([sample], "messages"));
    expect(line.messages[0]).toEqual({ role: "system", content: SLIP_PROMPT });
    expect(line.messages[1].content[0]).toEqual({ type: "image", image: "tickets/2027-01/a.jpg" });
    expect(line.messages[1].content[1].text).toContain("digit 2 looks curved");
    expect(line.messages[2]).toEqual({ role: "assistant", content: "12=5" });
  });

  test("raw format เก็บฟิลด์ข้อมูลดิบครบ", () => {
    const line = JSON.parse(formatTrainingJsonl([sample], "raw"));
    expect(line).toMatchObject({
      id: "s1",
      image: "tickets/2027-01/a.jpg",
      aiText: "1?=5",
      groundTruth: "12=5",
      wasCorrected: true,
      accuracy: 0,
    });
  });
});

describe("ai-training validation schemas", () => {
  test("updateTrainingSampleSchema ตรวจฟิลด์จำเป็น", () => {
    expect(updateTrainingSampleSchema.safeParse({ id: "s1", groundTruth: "", note: "", useInPrompt: true }).success).toBe(false);
    expect(updateTrainingSampleSchema.safeParse({ id: "s1", groundTruth: "12=5", note: "ok", useInPrompt: true }).success).toBe(true);
  });

  test("toggle/delete schemas ตรวจ id และ ids", () => {
    expect(toggleTrainingSampleSchema.safeParse({ id: "s1", useInPrompt: false }).success).toBe(true);
    expect(deleteTrainingSampleSchema.safeParse({ id: "s1" }).success).toBe(true);
    expect(deleteTrainingSamplesSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(deleteTrainingSamplesSchema.safeParse({ ids: ["s1", "s2"] }).success).toBe(true);
  });
});
