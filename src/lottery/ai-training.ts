/**
 * ระบบเรียนรู้จากการตรวจแก้โพย (AI Training: Few-Shot + Fine-Tune Dataset)
 *
 * 1. Auto-capture (`captureTrainingSample`):
 *    เมื่อคนตรวจแก้และยืนยันโพยจากรูป (status = CONFIRMED) ระบบจะบันทึกคู่
 *    (รูปโพย + ผลที่ AI อ่านรอบแรก + ข้อความที่ถูกต้องหลังคนยืนยัน) ลงตาราง ai_training_samples อัตโนมัติ
 *
 * 2. Dynamic Few-Shot (`loadFewShotExamples`):
 *    เมื่อบอทอ่านรูปโพยใบใหม่ ระบบจะดึงตัวอย่างที่คนยืนยันแล้ว (useInPrompt = true)
 *    โดยให้ความสำคัญกับคนส่งเดียวกัน (ลูกค้า/senderId เดียวกัน = ลายมือเดียวกัน) → กลุ่มเดียวกัน →
 *    ตัวอย่างที่ AI เคยพลาดแล้วคนแก้ถูก (wasCorrected = true) หรือมีหมายเหตุสอนลายมือ
 *    ส่งแนบเป็น multi-turn vision examples ให้ทั้ง Claude และ Ollama อ่านแม่นขึ้นทันที
 *
 * 3. Dataset Export (`formatTrainingJsonl`):
 *    แปลงตัวอย่างที่ยืนยันแล้วเป็นไฟล์ JSONL มาตรฐานสำหรับนำไป Fine-tune โมเดลของตัวเอง
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { computeSlipAccuracy, normalizeSlipLines } from "./ai-training-utils";
import { SLIP_PROMPT, type SlipFewShotExample } from "./image-ai";

export { computeSlipAccuracy, normalizeSlipLines };

/** จำนวนตัวอย่าง Few-Shot สูงสุดที่แนบไปตอนอ่านรูป 1 ใบ (สมดุลระหว่างความแม่นยำกับค่า token) */
export const FEW_SHOT_MAX = 2;

/** จำนวนตัวอย่างล่าสุดที่ดึงมาจัดอันดับคะแนนในหน่วยความจำ */
const CANDIDATE_POOL_LIMIT = 60;

type Tx = Prisma.TransactionClient;

export type CaptureTrainingInput = {
  dealerId: string;
  ticketId: string;
  status: string;
  rawText: string;
  groupId: string | null;
  customerId: string | null;
  senderId: string | null;
  senderName: string | null;
  image: {
    path: string | null;
    mimeType: string;
    ocrText: string | null;
    ocrReader: string | null;
  } | null;
};

/**
 * บันทึก/อัปเดตตัวอย่างฝึก AI อัตโนมัติจากโพยที่มีรูปและคนยืนยันแล้ว (CONFIRMED)
 * เรียกภายใน prisma.$transaction เดียวกับการบันทึกโพย — คืน true ถ้าบันทึกสำเร็จ, false ถ้าข้าม
 */
export async function captureTrainingSample(
  tx: Pick<Tx, "aiTrainingSample" | "customer">,
  ticket: CaptureTrainingInput,
): Promise<boolean> {
  if (ticket.status !== "CONFIRMED") return false;
  if (!ticket.image?.path) return false;
  const groundTruth = ticket.rawText.trim();
  if (!groundTruth) return false;

  const aiText = (ticket.image.ocrText ?? "").trim();
  const { wasCorrected, accuracy } = computeSlipAccuracy(aiText, groundTruth);

  let senderName = ticket.senderName;
  if (!senderName && ticket.customerId) {
    const customer = await tx.customer.findUnique({
      where: { id: ticket.customerId },
      select: { name: true },
    });
    senderName = customer?.name ?? null;
  }

  await tx.aiTrainingSample.upsert({
    where: { ticketId: ticket.ticketId },
    create: {
      dealerId: ticket.dealerId,
      ticketId: ticket.ticketId,
      groupId: ticket.groupId,
      customerId: ticket.customerId,
      senderId: ticket.senderId,
      senderName,
      imagePath: ticket.image.path,
      mimeType: ticket.image.mimeType,
      aiText,
      aiModel: ticket.image.ocrReader,
      groundTruth,
      wasCorrected,
      accuracy,
      useInPrompt: true,
    },
    update: {
      groupId: ticket.groupId,
      customerId: ticket.customerId,
      senderId: ticket.senderId,
      senderName,
      imagePath: ticket.image.path,
      mimeType: ticket.image.mimeType,
      // คงค่า aiText / aiModel เดิมไว้ถ้ามีอยู่แล้ว (กรณีคนแก้โพยซ้ำรอบสอง อย่าทับผลที่ AI อ่านรอบแรก)
      ...(aiText ? { aiText } : {}),
      ...(ticket.image.ocrReader ? { aiModel: ticket.image.ocrReader } : {}),
      groundTruth,
      wasCorrected,
      accuracy,
    },
  });

  return true;
}

export type FewShotCandidate = {
  id: string;
  ticketId: string | null;
  customerId: string | null;
  senderId: string | null;
  groupId: string | null;
  imagePath: string;
  mimeType: string;
  groundTruth: string;
  wasCorrected: boolean;
  note: string | null;
  updatedAt: Date;
};

export type FewShotTarget = {
  dealerId: string;
  customerId?: string | null;
  senderId?: string | null;
  groupId?: string | null;
  excludeTicketId?: string | null;
};

/**
 * จัดอันดับตัวอย่างที่เหมาะสมที่สุดสำหรับสอน AI อ่านรูปใบนี้:
 *   - ลูกค้า/คนส่งเดียวกัน = ลายมือเดียวกัน (คะแนนสูงสุด)
 *   - กลุ่มเดียวกัน = รูปแบบโพยใกล้เคียง
 *   - ตัวอย่างที่ AI เคยอ่านผิดแล้วคนแก้ถูก (wasCorrected) หรือมีหมายเหตุสอนลายมือ (note) มีคุณค่าสูงกว่า
 */
export function rankFewShotCandidates(
  candidates: readonly FewShotCandidate[],
  target: Omit<FewShotTarget, "dealerId">,
): FewShotCandidate[] {
  const scoreOf = (sample: FewShotCandidate) => {
    let score = 0;
    if (target.customerId && sample.customerId === target.customerId) score += 100;
    if (target.senderId && sample.senderId === target.senderId) score += 80;
    if (target.groupId && sample.groupId === target.groupId) score += 30;
    if (sample.wasCorrected) score += 20;
    if (sample.note?.trim()) score += 15;
    return score;
  };

  return candidates
    .filter((sample) => !target.excludeTicketId || sample.ticketId !== target.excludeTicketId)
    .map((sample) => ({ sample, score: scoreOf(sample) }))
    .sort((a, b) => b.score - a.score || b.sample.updatedAt.getTime() - a.sample.updatedAt.getTime())
    .map(({ sample }) => sample);
}

/**
 * โหลดตัวอย่าง Few-Shot พร้อมไบต์รูปภาพจากดิสก์สำหรับส่งให้ `readSlipImage`
 * ถ้าไฟล์รูปตัวอย่างไหนหายไปแล้วจะข้ามอย่างปลอดภัยไม่ทำให้การอ่านรูปหลักล้มเหลว
 */
export async function loadFewShotExamples(
  db: Pick<PrismaClient, "aiTrainingSample">,
  target: FewShotTarget,
  {
    limit = FEW_SHOT_MAX,
    readImage,
  }: {
    limit?: number;
    readImage?: (path: string) => Promise<Uint8Array | null>;
  } = {},
): Promise<SlipFewShotExample[]> {
  if (limit <= 0) return [];

  const reader = readImage ?? (await import("./image-store")).readTicketImage;

  let rows: FewShotCandidate[];
  try {
    rows = await db.aiTrainingSample.findMany({
      where: {
        dealerId: target.dealerId,
        useInPrompt: true,
        ...(target.excludeTicketId ? { NOT: { ticketId: target.excludeTicketId } } : {}),
      },
      orderBy: [{ wasCorrected: "desc" }, { updatedAt: "desc" }],
      take: CANDIDATE_POOL_LIMIT,
      select: {
        id: true,
        ticketId: true,
        customerId: true,
        senderId: true,
        groupId: true,
        imagePath: true,
        mimeType: true,
        groundTruth: true,
        wasCorrected: true,
        note: true,
        updatedAt: true,
      },
    });
  } catch {
    // ฐานข้อมูลยังไม่ได้ migrate ตาราง ai_training_samples → อ่านรูปต่อได้ปกติโดยไม่ใช้ตัวอย่าง
    return [];
  }

  if (rows.length === 0) return [];

  const ranked = rankFewShotCandidates(rows, target);
  const examples: SlipFewShotExample[] = [];

  for (const candidate of ranked) {
    if (examples.length >= limit) break;
    const data = await reader(candidate.imagePath).catch(() => null);
    if (!data) continue;
    examples.push({
      data,
      mimeType: candidate.mimeType,
      groundTruth: candidate.groundTruth,
      note: candidate.note ?? undefined,
    });
  }

  return examples;
}

export type ExportableTrainingSample = {
  id: string;
  imagePath: string;
  mimeType: string;
  aiText: string;
  aiModel: string | null;
  groundTruth: string;
  wasCorrected: boolean;
  accuracy: number;
  note: string | null;
  senderName: string | null;
  createdAt: Date | string;
};

export type ExportFormat = "messages" | "raw";

/**
 * แปลงตัวอย่างฝึกเป็น JSONL สำหรับนำไป Fine-tune (OpenAI / Qwen-VL / Gemma Vision / Unsloth)
 * - messages: รูปแบบ ChatML vision standard พร้อม SLIP_PROMPT
 * - raw: รูปแบบข้อมูลดิบ (imagePath, aiText, groundTruth, accuracy, note)
 */
export function formatTrainingJsonl(samples: readonly ExportableTrainingSample[], format: ExportFormat = "messages"): string {
  return samples
    .map((sample) => {
      if (format === "raw") {
        return JSON.stringify({
          id: sample.id,
          image: sample.imagePath,
          mimeType: sample.mimeType,
          aiText: sample.aiText,
          aiModel: sample.aiModel,
          groundTruth: sample.groundTruth,
          wasCorrected: sample.wasCorrected,
          accuracy: sample.accuracy,
          note: sample.note,
          senderName: sample.senderName,
          createdAt: sample.createdAt instanceof Date ? sample.createdAt.toISOString() : sample.createdAt,
        });
      }

      const userPrompt = sample.note?.trim()
        ? `Transcribe this slip.\nHandwriting note: ${sample.note.trim()}`
        : "Transcribe this slip.";

      return JSON.stringify({
        messages: [
          { role: "system", content: SLIP_PROMPT },
          {
            role: "user",
            content: [
              { type: "image", image: sample.imagePath },
              { type: "text", text: userPrompt },
            ],
          },
          { role: "assistant", content: sample.groundTruth },
        ],
        metadata: {
          id: sample.id,
          aiModel: sample.aiModel,
          aiText: sample.aiText,
          wasCorrected: sample.wasCorrected,
          accuracy: sample.accuracy,
          senderName: sample.senderName,
        },
      });
    })
    .join("\n");
}
