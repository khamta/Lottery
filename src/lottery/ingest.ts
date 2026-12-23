import type { Prisma, PrismaClient } from "@prisma/client";

import { logAudit, type AuditActor } from "@/lib/audit";
import { nextBillNo } from "./bill";
import { acceptsTickets } from "./draw-status";
import type { LotteryTypeValue } from "./labels";
import { isAiRead, type AiRead } from "./image-ai";
import { imageToTicketText, OCR_SERVICE_READER, transcribeImage, type OcrResult } from "./image-text";
import { GROUP_READ_SELECT, groupParseOptions, groupReadOf } from "./group-read";
import { DEFAULT_LAK_MULTIPLIER, parseTicket, type Currency } from "./parser";
import { READ_RULES_MAX, type ReadRuleSpec } from "./read-rules";
import {
  holdForReview,
  isTicketMessage,
  readAiTicketText,
  readImageTicketText,
  readTicketText,
  type ReadOptions,
  type TicketRecord,
  type TicketStatusValue,
} from "./ticket";

/**
 * นำข้อความจากกลุ่ม WhatsApp เข้าระบบเป็นโพย — บอท (worker/whatsapp.ts) เรียกใช้
 * ไม่ผูกกับไลบรารี WhatsApp: รับข้อความที่แปลงเป็นรูปแบบกลางแล้ว จึงเทสต์ได้โดยไม่ต้องต่อ WhatsApp จริง
 *
 * กติกา
 *  - ข้อความเป็นของแม่หวยที่กลุ่มนั้นผูกไว้ (dealerId) — งวดและลูกค้าที่จับคู่มาจากแม่หวยนั้นเท่านั้น
 *  - ข้อความลงงวดที่เปิดรับล่าสุดของแม่หวย ประเภทหวยเดียวกับกลุ่ม (ไม่มีงวดเปิด = ไม่นำเข้า)
 *    หวยเวียดนามวันเดียวเปิดได้หลายงวด (V3–V9) — กลุ่มหนึ่งผูกกับประเภทเดียว จึงไม่ปนกัน
 *  - อ่านได้ไม่ครบ = โพยรอตรวจ ยังไม่นับยอด (บอทไม่เดา และไม่ยืนยันแทนคน)
 *  - ข้อความที่มีแต่ยอดรวม (ລວມ150) ต่อท้ายโพยล่าสุดของคนเดิม เพื่อใช้ตรวจยอด
 *  - ข้อความที่ WhatsApp ถอดรหัสไม่ได้ = โพยรอตรวจที่ข้อความว่าง ให้คนดูแชตแล้ววางข้อความเอง
 *    (ไม่ปล่อยให้โพยหายเงียบ ๆ) — ถ้าข้อความจริงตามมาทีหลัง ระบบเติมให้เอง
 *  - รูปโพย: เก็บรูปเข้าระบบก่อน (โพยรอตรวจ ข้อความ = คำบรรยายรูป) แล้วบอทค่อยอ่านรูปด้วย AI ตามคิว
 *    กลุ่มตั้งไม่ให้อ่านรูป (readImages = false) → เก็บรูปไว้เป็นโพยรอตรวจเฉย ๆ (ocrStatus = SKIPPED) ให้คนดูรูปเอง
 *    ได้ข้อความแล้วอ่านเหมือนข้อความในแชตทั่วไป: อ่านได้ครบ = นับยอดเลย · มีบรรทัดที่อ่านไม่ออก = รอตรวจกับรูป
 *  - audit log บันทึกในนาม "ระบบ" (ไม่มี user)
 */

export type MessageSender = {
  /** JID ของคนส่งในกลุ่ม */
  senderId: string;
  /** เบอร์คนส่ง ตัวเลขล้วน (null = WhatsApp ไม่เปิดเผยเบอร์) — ใช้จับคู่กับลูกค้า */
  senderPhone: string | null;
  senderName: string | null;
};

type MessageMeta = MessageSender & {
  /** รหัสข้อความ WhatsApp — กันนำเข้าซ้ำ */
  id: string;
  /** แม่หวยที่กลุ่มของข้อความนี้ผูกไว้ */
  dealerId: string;
  /** กลุ่ม WhatsApp (whatsapp_groups.id) ที่ข้อความนี้มา — รายงานตามบิลจัดกลุ่มตามนี้ */
  groupId?: string | null;
  /** ประเภทหวยที่กลุ่มผูกไว้ — ลงงวดที่เปิดรับของประเภทนี้ (ไม่ระบุ = หวยลาว) */
  lottery?: LotteryTypeValue;
  /** เวลาที่ส่งในแชต — ไม่ระบุ = ตอนนี้ */
  sentAt?: Date;
  /** ข้อความที่ส่งมาระหว่างบอทไม่ได้ออนไลน์ (WhatsApp ส่งตามมาตอนต่อใหม่) */
  offline?: boolean;
  /** กลุ่มให้อ่านรูปโพยด้วย AI ไหม (whatsapp_groups.readImages) — false = เก็บรูปไว้รอคนตรวจ · ไม่ระบุ = อ่าน */
  readImages?: boolean;
  /** ตั้งค่าการอ่านโพยของกลุ่ม (whatsapp_groups) — เลข 3 ตัวแทงล่างได้ไหม · ไม่ระบุ = 3 ตัวบนอย่างเดียว */
  threeDigitBottom?: boolean;
  /** สกุลเงินเมื่อทั้งโพยไม่ระบุสกุลเงิน · ไม่ระบุ = กีบ */
  currency?: Currency;
};

export type IncomingMessage = MessageMeta & { text: string };

export type IncomingImage = MessageMeta & {
  /** ไฟล์รูปที่บอทบันทึกลงโฟลเดอร์ uploads แล้ว (image-store.ts) — ตารางเก็บแค่ path */
  image: { path: string; mimeType: string };
  /** คำบรรยายใต้รูป (ว่างได้) — ต่อท้ายข้อความที่อ่านจากรูป */
  caption: string;
};

/**
 * ผลอ่านรูป — text = ข้อความโพยที่ใส่หน้าข้อความของโพย
 * บริการ OCR: ข้อความที่กรองตามกติกาแล้ว (ขั้นที่ 2 ของ image-text.ts) · Claude: ข้อความโพยที่ถอดจากรูปตรง ๆ (image-ai.ts)
 */
export type OcrOutcome = { text: string; ocr: OcrResult | AiRead } | { error: string };

export type SkipReason =
  | "not-ticket"
  | "duplicate"
  | "no-open-draw"
  /** ข้อความค้างส่งที่ส่งมาก่อนงวดปัจจุบันจะเปิด — เป็นของงวดก่อน */
  | "before-draw"
  | "unknown-message"
  | "draw-closed"
  /** อ่านรูปใหม่ (reapplyOcr): คนแก้หรือยืนยันโพยนี้แล้ว — ไม่ทับงานของคน */
  | "edited-by-user"
  /** อ่านรูปใหม่ (reapplyOcr): กติกาใหม่ได้ข้อความเท่าเดิม */
  | "unchanged"
  /** อ่านรูปใหม่ (reapplyOcr): รูปนี้ Claude อ่าน ไม่มีผล OCR ให้กรองใหม่ */
  | "read-by-ai";

export type IngestResult =
  | {
      action: "created" | "recovered" | "undecryptable" | "total-attached" | "edited" | "image" | "ocr" | "ocr-failed";
      ticketId: string;
      status: TicketStatusValue;
    }
  | { action: "revoked"; ticketId: string }
  | { action: "skipped"; reason: SkipReason };

/** ข้อความยอดรวมต้องตามหลังโพยไม่เกินเท่านี้ จึงถือว่าเป็นของโพยนั้น */
export const TOTAL_WINDOW_MS = 10 * 60 * 1000;

type Tx = Prisma.TransactionClient;
type Read = TicketRecord;

const summaryOf = (text: string) => text.split("\n")[0]!.slice(0, 60);

/** สวิตช์ "นับยอดอัตโนมัติ" ของแม่หวย (หน้าโพย) — ไม่พบแม่หวย = เปิด (ค่าเริ่มต้น) */
async function aiAutoCountOf(client: Pick<Tx, "dealer">, dealerId: string): Promise<boolean> {
  const dealer = await client.dealer.findUnique({ where: { id: dealerId }, select: { aiAutoCount: true } });
  return dealer?.aiAutoCount ?? true;
}

/** โพยที่บอทสร้างไว้แทนข้อความที่ถอดรหัสไม่ได้: รอตรวจ + ข้อความว่าง (โพยจากรูปที่ยังไม่ได้อ่านก็ข้อความว่าง จึงต้องเช็ครูปด้วย) */
const isPlaceholder = (ticket: { status: string; rawText: string }, hasImage = false) =>
  !hasImage && ticket.status === "REVIEW" && ticket.rawText === "";

const hasIssue = (issues: Prisma.JsonValue, code: string) =>
  Array.isArray(issues) && issues.some((issue) => (issue as { code?: string } | null)?.code === code);

/** โพยที่ AI อ่านแล้วรอคนตรวจตามที่แม่หวยตั้ง (AI_HOLD) — อ่านใหม่เพราะเหตุอื่นก็ยังรอคนตรวจ ไม่นับยอดเอง */
const keepHold = (read: Read, issues: Prisma.JsonValue) => (hasIssue(issues, "AI_HOLD") ? holdForReview(read) : read);

/** โพยจากรูปที่ OCR ยังไม่ได้อ่าน ต้องคงสถานะรอรูปไว้ — นอกนั้น (รวมโพยจากรูปที่อ่านแล้ว) อ่านตามข้อความปกติ */
const reread = (text: string, options: ReadOptions, imagePending: boolean, issues: Prisma.JsonValue) => {
  if (imagePending) return readImageTicketText(text, options);
  const read = readTicketText(text, options);
  return read && keepHold(read, issues);
};

/** บรรทัดยอดรวมที่ image-text.ts ใส่ไว้ท้ายข้อความ */
const withoutTotal = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.startsWith("ລວມ"))
    .join("\n")
    .trim();

/**
 * ข้อความที่อ่านจากรูป + ข้อความที่มากับโพย (คำบรรยายใต้รูป / ยอดรวมที่ส่งตามมา)
 * ยอดรวมที่ส่งเป็นข้อความเชื่อได้กว่ายอดที่ OCR อ่านจากรูป — ไม่ให้นับยอดรวมซ้ำสองครั้ง
 */
function withImageText(ocrText: string, rest: string, options: ReadOptions, separator = "\n\n") {
  const fromImage = parseTicket(rest, options).declaredTotal !== null ? withoutTotal(ocrText) : ocrText;
  return { fromImage, text: fromImage && rest ? `${fromImage}${separator}${rest}` : fromImage || rest };
}

/** ตั้งค่าการอ่านของกลุ่มที่บอทส่งมากับข้อความ (บอทโหลดไว้แล้ว ไม่ต้องอ่านฐานข้อมูลซ้ำ) */
const messageRead = (message: MessageMeta) =>
  groupParseOptions({ threeDigitBottom: message.threeDigitBottom ?? false, currency: message.currency ?? "LAK" });

type RulesClient = Pick<Tx, "readRule">;

/** เงื่อนไขอ่านโพยที่ผู้ใช้กำหนดเองของแม่หวย (read-rules.ts) — ใช้ทุกครั้งที่อ่านข้อความโพย */
export function rulesOf(client: RulesClient, dealerId: string): Promise<ReadRuleSpec[]> {
  return client.readRule.findMany({
    where: { dealerId, isActive: true },
    orderBy: { createdAt: "asc" },
    take: READ_RULES_MAX,
    select: { kind: true, find: true, replace: true },
  });
}

/** แทนที่รายการแทงของโพยด้วยผลการอ่านข้อความใหม่ */
async function rewriteTicket(
  tx: Tx,
  ticket: { id: string; drawId: string },
  fields: Read["fields"] & { editedAt?: Date },
  bets: Read["bets"],
) {
  await tx.bet.deleteMany({ where: { ticketId: ticket.id } });
  const updated = await tx.ticket.update({ where: { id: ticket.id }, data: fields });
  if (bets.length > 0) {
    await tx.bet.createMany({ data: bets.map((bet) => ({ ...bet, ticketId: ticket.id, drawId: ticket.drawId })) });
  }
  return updated;
}

/** โพยรอตรวจที่ไม่มีรายการแทง — text ว่าง = ข้อความที่ถอดรหัสไม่ได้ */
function unreadable(text: string, lakMultiplier: number): Read {
  return {
    fields: {
      status: "REVIEW",
      rawText: text,
      lakMultiplier,
      issues: [{ code: "UNREADABLE", line: 0, text: summaryOf(text) }],
      totalLak: 0,
      totalThb: 0,
      betCount: 0,
    },
    bets: [],
  };
}

/** งวดที่จะลงโพย + ลูกค้าที่ตรงกับเบอร์คนส่ง (ของแม่หวยเดียวกัน) — คืนเหตุผลเมื่อไม่ควรนำเข้า */
async function findTarget(tx: Tx, message: MessageMeta) {
  const draw = await tx.draw.findFirst({
    where: {
      dealerId: message.dealerId,
      status: "OPEN",
      lottery: message.lottery ?? "LAO",
      // ยังไม่ถึงเวลาออกผล ณ เวลาที่ส่งข้อความ (บอทปิดสถานะให้ตามมาไม่กี่วินาที)
      OR: [{ closesAt: null }, { closesAt: { gt: message.sentAt ?? new Date() } }],
    },
    orderBy: [{ drawDate: "desc" }, { createdAt: "desc" }],
    select: { id: true, createdAt: true, drawDate: true },
  });
  if (!draw) return { skip: "no-open-draw" } as const;
  if (message.offline && message.sentAt && message.sentAt < draw.createdAt) return { skip: "before-draw" } as const;

  const customer = message.senderPhone
    ? await tx.customer.findUnique({
        where: { dealerId_phone: { dealerId: message.dealerId, phone: message.senderPhone } },
        select: { id: true, lakMultiplier: true },
      })
    : null;

  return { skip: null, draw, customer };
}

/** สร้างโพยจาก WhatsApp พร้อมรายการแทงและ audit log */
async function createTicket(tx: Tx, message: MessageMeta, drawId: string, customerId: string | null, read: Read) {
  const ticket = await tx.ticket.create({
    data: {
      ...read.fields,
      drawId,
      // เลขบิลตามเวลาเดียวกับเวลาของโพย
      billNo: await nextBillNo(tx, message.sentAt ?? new Date()),
      customerId,
      source: "WHATSAPP",
      waMessageId: message.id,
      senderId: message.senderId,
      senderName: message.senderName ?? message.senderPhone,
      groupId: message.groupId ?? null,
      // เวลาของโพย = เวลาที่ส่งในแชต (ข้อความค้างส่งจะไม่ถูกลงเวลาเป็นตอนที่บอทกลับมาออนไลน์)
      ...(message.sentAt ? { createdAt: message.sentAt } : {}),
    },
  });
  if (read.bets.length > 0) {
    await tx.bet.createMany({ data: read.bets.map((bet) => ({ ...bet, ticketId: ticket.id, drawId })) });
  }

  await logAudit(tx, {
    action: "CREATE",
    entity: "Ticket",
    entityId: ticket.id,
    summary: summaryOf(ticket.rawText) || ticket.senderName,
    after: ticket,
  });

  return ticket;
}

export async function ingestMessage(db: PrismaClient, message: IncomingMessage): Promise<IngestResult> {
  const rules = await rulesOf(db, message.dealerId);
  const group = messageRead(message);
  const probe = parseTicket(message.text, { rules, ...group });
  const isTicket = isTicketMessage(probe);

  const result = await db.$transaction(async (tx): Promise<IngestResult | null> => {
    const existing = await tx.ticket.findUnique({
      where: { waMessageId: message.id },
      include: { draw: { select: { status: true, closesAt: true, drawDate: true } } },
    });

    if (existing) {
      const { draw, ...before } = existing;
      if (!isPlaceholder(before)) return { action: "skipped", reason: "duplicate" };
      if (!acceptsTickets(draw)) return { action: "skipped", reason: "draw-closed" };

      const read = isTicket
        ? readTicketText(message.text, { lakMultiplier: before.lakMultiplier, rules, ...group, drawDate: draw.drawDate })
        : null;
      // ข้อความจริงของโพยที่เคยถอดรหัสไม่ได้มาถึงแล้ว (แต่ไม่ใช่โพย เช่น พิมพ์แค่วันที่งวด)
      if (!read) {
        await tx.ticket.delete({ where: { id: before.id } });
        await logAudit(tx, {
          action: "DELETE",
          entity: "Ticket",
          entityId: before.id,
          summary: before.senderName,
          before,
        });
        return null;
      }

      const ticket = await rewriteTicket(tx, before, read.fields, read.bets);
      await logAudit(tx, {
        action: "UPDATE",
        entity: "Ticket",
        entityId: ticket.id,
        summary: summaryOf(ticket.rawText),
        before,
        after: ticket,
      });
      return { action: "recovered", ticketId: ticket.id, status: ticket.status };
    }

    if (!isTicket) return null;

    const target = await findTarget(tx, message);
    if (target.skip) return { action: "skipped", reason: target.skip };

    const read = readTicketText(message.text, {
      lakMultiplier: target.customer?.lakMultiplier ?? DEFAULT_LAK_MULTIPLIER,
      rules,
      ...group,
      drawDate: target.draw.drawDate,
    });
    if (!read) return null;
    const ticket = await createTicket(tx, message, target.draw.id, target.customer?.id ?? null, read);
    return { action: "created", ticketId: ticket.id, status: ticket.status };
  });

  if (result) return result;
  return probe.declaredTotal !== null ? attachTotal(db, message) : { action: "skipped", reason: "not-ticket" };
}

/**
 * WhatsApp ถอดรหัสข้อความนี้ไม่ได้ (และขอส่งใหม่แล้วไม่สำเร็จ) → สร้างโพยรอตรวจที่ข้อความว่าง
 * เพื่อให้คนเห็นในคิวรอตรวจ แล้วดูข้อความจริงในแชตมาวางเอง
 */
export async function ingestUndecryptable(db: PrismaClient, message: MessageMeta): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const duplicate = await tx.ticket.findUnique({ where: { waMessageId: message.id }, select: { id: true } });
    if (duplicate) return { action: "skipped", reason: "duplicate" };

    const target = await findTarget(tx, message);
    if (target.skip) return { action: "skipped", reason: target.skip };

    const read = unreadable("", target.customer?.lakMultiplier ?? DEFAULT_LAK_MULTIPLIER);
    const ticket = await createTicket(tx, message, target.draw.id, target.customer?.id ?? null, read);
    return { action: "undecryptable", ticketId: ticket.id, status: ticket.status };
  });
}

/**
 * รูปโพยจากกลุ่ม → เก็บรูปเข้าระบบก่อน เป็นโพยรอตรวจที่ข้อความ = คำบรรยายรูป (OCR ยังไม่ได้อ่าน)
 * บอทส่งรูปเข้าคิว OCR ต่อเอง แล้วเรียก applyOcr เมื่ออ่านเสร็จ — รูปจึงไม่หายแม้บริการ OCR ล่มหรือบอทรีสตาร์ต
 * บอทบันทึกไฟล์รูปไว้ก่อนเรียกฟังก์ชันนี้ — ผลที่ไม่ใช่ image/recovered แปลว่าไม่ได้ใช้ไฟล์นั้น บอทลบทิ้งเอง
 */
export async function ingestImage(db: PrismaClient, message: IncomingImage): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const rules = await rulesOf(tx, message.dealerId);
    const group = messageRead(message);
    const imageData = {
      mimeType: message.image.mimeType,
      path: message.image.path,
      ...(message.readImages === false ? { ocrStatus: "SKIPPED" as const } : {}),
    };
    const existing = await tx.ticket.findUnique({
      where: { waMessageId: message.id },
      include: { draw: { select: { status: true, closesAt: true, drawDate: true } }, image: { select: { id: true } } },
    });

    if (existing) {
      const { draw, image, ...before } = existing;
      if (!isPlaceholder(before, !!image)) return { action: "skipped", reason: "duplicate" };
      if (!acceptsTickets(draw)) return { action: "skipped", reason: "draw-closed" };

      // ข้อความที่เคยถอดรหัสไม่ได้ จริง ๆ แล้วเป็นรูป
      const read = readImageTicketText(message.caption, {
        lakMultiplier: before.lakMultiplier,
        rules,
        ...group,
        drawDate: draw.drawDate,
      });
      const ticket = await rewriteTicket(tx, before, read.fields, read.bets);
      await tx.ticketImage.create({ data: { ...imageData, ticketId: ticket.id } });
      await logAudit(tx, {
        action: "UPDATE",
        entity: "Ticket",
        entityId: ticket.id,
        summary: summaryOf(ticket.rawText) || ticket.senderName,
        before,
        after: ticket,
      });
      return { action: "recovered", ticketId: ticket.id, status: ticket.status };
    }

    const target = await findTarget(tx, message);
    if (target.skip) return { action: "skipped", reason: target.skip };

    const read = readImageTicketText(message.caption, {
      lakMultiplier: target.customer?.lakMultiplier ?? DEFAULT_LAK_MULTIPLIER,
      rules,
      ...group,
      drawDate: target.draw.drawDate,
    });
    const ticket = await createTicket(tx, message, target.draw.id, target.customer?.id ?? null, read);
    await tx.ticketImage.create({ data: { ...imageData, ticketId: ticket.id } });
    return { action: "image", ticketId: ticket.id, status: ticket.status };
  });
}

/**
 * OCR อ่านรูปเสร็จ → เอาข้อความที่แปลงได้ใส่หน้าข้อความเดิมของโพย (คำบรรยายรูป / ยอดรวมที่ส่งตามมา)
 * แล้วอ่านเหมือนข้อความในแชตทั่วไป ตามสวิตช์ "นับยอดอัตโนมัติ" ของแม่หวย (dealers.aiAutoCount)
 * เปิด: อ่านได้ครบทุกบรรทัดและยอดรวมตรง = นับยอดเลย · มีบรรทัดที่อ่านไม่ออก/ยอดรวมไม่ตรง = รอตรวจกับรูป · ปิด: รอคนตรวจทุกใบ
 * ไม่ได้อะไรที่เป็นโพยเลย = ยังรอคนดูรูป
 * คนบันทึกโพยไปก่อนแล้ว (พิมพ์เองระหว่างรอคิว) หรืองวดปิดแล้ว → เก็บผล OCR ไว้เฉย ๆ ไม่แตะข้อความที่คนแก้
 */
export async function applyOcr(db: PrismaClient, ticketId: string, outcome: OcrOutcome): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.ticket.findUnique({
      where: { id: ticketId },
      include: {
        draw: { select: { status: true, closesAt: true, dealerId: true, drawDate: true } },
        image: { select: { ocrStatus: true } },
      },
    });
    if (!existing?.image) return { action: "skipped", reason: "unknown-message" };
    const { draw, image, ...before } = existing;
    const ocrAt = new Date();

    if ("error" in outcome) {
      await tx.ticketImage.update({
        where: { ticketId },
        data: { ocrStatus: "FAILED", ocrError: outcome.error.slice(0, 500), ocrAt, ocrEngine: null },
      });
      return { action: "ocr-failed", ticketId, status: before.status };
    }

    const done = {
      ocrStatus: "DONE" as const,
      ocr: outcome.ocr as Prisma.InputJsonValue,
      transcript: isAiRead(outcome.ocr) ? outcome.ocr.text : transcribeImage(outcome.ocr),
      ocrError: null,
      ocrAt,
      ocrEngine: null,
      ocrReader: isAiRead(outcome.ocr) ? outcome.ocr.model : OCR_SERVICE_READER,
    };
    // คนบันทึกผ่านหน้าโพยแล้ว = อ่านด้วยกติกาข้อความปกติ issue FROM_IMAGE จึงหายไป
    const untouched = image.ocrStatus === "PENDING" && hasIssue(before.issues, "FROM_IMAGE") && draw.status === "OPEN";
    if (!untouched || !outcome.text.trim()) {
      // ocrText = "" บอกว่าข้อความของโพยยังไม่มีส่วนจากรูป — กติกาใหม่อ่านรูปได้เมื่อไหร่ reapplyOcr เติมให้
      await tx.ticketImage.update({ where: { ticketId }, data: { ...done, ocrText: untouched ? "" : null } });
      return { action: "ocr", ticketId, status: before.status };
    }

    const options = {
      lakMultiplier: before.lakMultiplier,
      rules: await rulesOf(tx, draw.dealerId),
      ...(await groupReadOf(tx, before.groupId)),
      drawDate: draw.drawDate,
    };
    const { fromImage, text } = withImageText(outcome.text, before.rawText, options);
    await tx.ticketImage.update({ where: { ticketId }, data: { ...done, ocrText: fromImage } });
    const read = readAiTicketText(text, options, await aiAutoCountOf(tx, draw.dealerId)) ?? readImageTicketText(text, options);
    const ticket = await rewriteTicket(tx, before, read.fields, read.bets);

    await logAudit(tx, {
      action: "UPDATE",
      entity: "Ticket",
      entityId: ticket.id,
      summary: summaryOf(ticket.rawText),
      before,
      after: ticket,
    });

    return { action: "ocr", ticketId: ticket.id, status: ticket.status };
  });
}

/** ส่วนท้ายของข้อความโพยต่อจากข้อความที่อ่านจากรูป — null = ข้อความไม่ได้ขึ้นต้นด้วยข้อความจากรูป (คนแก้แล้ว) */
function afterImageText(rawText: string, ocrText: string) {
  if (!ocrText) return { separator: "\n\n", rest: rawText };
  if (rawText !== ocrText && !rawText.startsWith(`${ocrText}\n`)) return null;
  const tail = rawText.slice(ocrText.length);
  const separator = tail.match(/^\n*/)![0];
  return { separator, rest: tail.slice(separator.length) };
}

/**
 * กติกากรองรูปเปลี่ยน (image-text.ts) → อ่านรูปที่เก็บไว้แล้วใหม่จากผล OCR เดิม ไม่ต้องให้ OCR อ่านรูปซ้ำ — `bun run ocr:reapply`
 * ขั้นที่ 1 (transcript) อัปเดตทุกรูป · ข้อความโพยเขียนทับเฉพาะโพยที่ยังเป็นของระบบล้วน ๆ:
 * งวดยังเปิด · ไม่มีคนแก้หรือยืนยัน (audit log ที่มี user) · ข้อความยังขึ้นต้นด้วยข้อความจากรูปที่ระบบใส่ไว้ครั้งก่อน
 * ส่วนท้าย (คำบรรยายใต้รูป / ยอดรวมที่ส่งตามมา) คงไว้ตามเดิม
 */
export async function reapplyOcr(db: PrismaClient, ticketId: string): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.ticket.findUnique({
      where: { id: ticketId },
      include: {
        draw: { select: { status: true, closesAt: true, dealerId: true, drawDate: true } },
        image: { select: { ocrStatus: true, ocr: true, ocrText: true } },
      },
    });
    if (!existing?.image?.ocr || existing.image.ocrStatus !== "DONE") return { action: "skipped", reason: "unknown-message" };
    const { draw, image, ...before } = existing;
    if (isAiRead(image.ocr)) return { action: "skipped", reason: "read-by-ai" };
    const ocr = image.ocr as unknown as OcrResult;
    const ocrText = imageToTicketText(ocr);

    await tx.ticketImage.update({ where: { ticketId }, data: { transcript: transcribeImage(ocr) } });
    if (!acceptsTickets(draw)) return { action: "skipped", reason: "draw-closed" };

    const byUser = await tx.auditLog.findFirst({
      where: { entity: "Ticket", entityId: ticketId, userId: { not: null } },
      select: { id: true },
    });
    // โพยที่อ่านก่อนมีคอลัมน์ ocrText: ข้อความจากรูปครั้งก่อน = ผลของกติกาชุดที่ใช้ตอนนั้น
    // (ใช้ได้ถ้ารันครั้งแรกก่อนเปลี่ยนกติกา) — ไม่ตรง = ถือว่าคนแก้แล้ว ไม่ทับ
    const previous =
      image.ocrText ?? [ocrText, withoutTotal(ocrText)].find((text) => afterImageText(before.rawText, text) !== null);
    const after = byUser || previous === undefined ? null : afterImageText(before.rawText, previous);
    if (!after) return { action: "skipped", reason: "edited-by-user" };

    const options = {
      lakMultiplier: before.lakMultiplier,
      rules: await rulesOf(tx, draw.dealerId),
      ...(await groupReadOf(tx, before.groupId)),
      drawDate: draw.drawDate,
      allowTotalMismatch: false,
    };
    const { fromImage, text } = withImageText(ocrText, after.rest, options, after.separator || "\n\n");
    await tx.ticketImage.update({ where: { ticketId }, data: { ocrText: fromImage } });
    if (text === before.rawText) return { action: "skipped", reason: "unchanged" };

    const read = readTicketText(text, options) ?? readImageTicketText(text, options);
    const ticket = await rewriteTicket(tx, before, read.fields, read.bets);
    await logAudit(tx, {
      action: "UPDATE",
      entity: "Ticket",
      entityId: ticket.id,
      summary: summaryOf(ticket.rawText),
      before,
      after: ticket,
    });

    return { action: "ocr", ticketId: ticket.id, status: ticket.status };
  });
}

/** เหตุที่สั่งอ่านรูปใหม่ไม่ได้ */
export type RereadSkip = "not-found" | "no-image" | "not-review" | "reading" | "draw-closed";

/**
 * คนสั่งอ่านรูปของโพยรอตรวจใหม่ (หน้าโพย) → โพยกลับเป็น "รอรูป" แล้วรูปเข้าคิวของบอทอีกครั้ง อ่านด้วย AI (รุ่นแม่น)
 * บอท (worker/ocr.ts) เห็นรูปที่ ocrStatus = PENDING (ocrEngine = AI = คนสั่ง) → applyOcr ตามเส้นทางเดิมทุกอย่าง
 * รูปจากกลุ่มที่ไม่ให้อ่าน (SKIPPED) สั่งอ่านจากที่นี่ได้เช่นกัน
 *
 * ข้อความจากรูปครั้งก่อนถูกตัดออก ส่วนท้าย (คำบรรยายใต้รูป / ยอดรวมที่ส่งตามมา) คงไว้ให้ applyOcr ต่อท้ายข้อความใหม่
 * คนแก้ข้อความไปแล้ว (ข้อความไม่ได้ขึ้นต้นด้วยข้อความจากรูป) = คนสั่งอ่านใหม่ทั้งที่รู้ ข้อความเดิมจึงถูกแทนทั้งหมด
 * (ข้อความเดิมยังอยู่ใน audit log) · เฉพาะโพยรอตรวจในงวดที่ยังเปิดรับ — โพยที่นับยอดแล้วไม่แตะ
 * คืน null = สั่งแล้ว
 */
export async function requestImageReread(
  db: PrismaClient,
  ticketId: string,
  dealerId: string,
  user: AuditActor,
): Promise<RereadSkip | null> {
  const result = await db.$transaction((tx) => queueImageReread(tx, ticketId, dealerId, user, null));
  return typeof result === "string" ? result : null;
}

/** รูปที่คนแก้แล้ว (ครอป / ลบ / หมุน) บันทึกลงดิสก์แล้ว — path ใต้โฟลเดอร์ uploads */
export type EditedImage = { path: string; mimeType: string };

/**
 * คนแก้รูปโพยรอตรวจ (ครอป / ยางลบ / หมุน) แล้วสั่งอ่านใหม่ — เปลี่ยนรูปและเข้าคิวอ่านใน transaction เดียว
 * เงื่อนไขเดียวกับ requestImageReread ทุกข้อ (ไม่ผ่าน = รูปเดิมไม่ถูกแตะ คนเรียกลบไฟล์ใหม่ทิ้งเอง)
 * รูปต้นฉบับ (ก่อนแก้ครั้งแรก) เก็บไว้ใน originalPath เสมอ — รูปที่แก้รอบก่อน ๆ ไม่มีใครใช้แล้ว คืน path ให้คนเรียกลบไฟล์
 */
export async function replaceImageAndReread(
  db: PrismaClient,
  ticketId: string,
  dealerId: string,
  user: AuditActor,
  edited: EditedImage,
): Promise<{ skip: RereadSkip } | { stalePath: string | null }> {
  const result = await db.$transaction((tx) => queueImageReread(tx, ticketId, dealerId, user, edited));
  return typeof result === "string" ? { skip: result } : result;
}

async function queueImageReread(
  tx: Prisma.TransactionClient,
  ticketId: string,
  dealerId: string,
  user: AuditActor,
  edited: EditedImage | null,
): Promise<RereadSkip | { stalePath: string | null }> {
  const existing = await tx.ticket.findFirst({
    where: { id: ticketId, draw: { dealerId } },
    include: {
      draw: { select: { status: true, closesAt: true, drawDate: true } },
      image: { select: { ocrStatus: true, ocrText: true, path: true, originalPath: true } },
    },
  });
  if (!existing) return "not-found";
  const { draw, image, ...before } = existing;
  if (!image?.path) return "no-image";
  if (before.status !== "REVIEW") return "not-review";
  if (image.ocrStatus === "PENDING") return "reading";
  if (!acceptsTickets(draw)) return "draw-closed";

  // ไม่มีข้อความจากรูปครั้งก่อน: ยังเป็นของระบบล้วน (มี FROM_IMAGE) = ข้อความทั้งหมดคือส่วนท้าย · คนพิมพ์เองแล้ว = แทนทั้งหมด
  const rest = image.ocrText
    ? (afterImageText(before.rawText, image.ocrText)?.rest ?? "")
    : hasIssue(before.issues, "FROM_IMAGE")
      ? before.rawText
      : "";
  const read = readImageTicketText(rest, {
    lakMultiplier: before.lakMultiplier,
    rules: await rulesOf(tx, dealerId),
    ...(await groupReadOf(tx, before.groupId)),
    drawDate: draw.drawDate,
  });
  // แก้รูป = คนแก้โพย (ปุ่ม "แก้ไขล่าสุด" ของหน้าโพย) · สั่งอ่านใหม่เฉย ๆ ไม่นับ
  const ticket = await rewriteTicket(tx, before, edited ? { ...read.fields, editedAt: new Date() } : read.fields, read.bets);
  await tx.ticketImage.update({
    where: { ticketId },
    data: {
      ocrStatus: "PENDING",
      ocrEngine: "AI",
      ocrReader: null,
      ocrError: null,
      ocrText: null,
      ...(edited
        ? {
            path: edited.path,
            mimeType: edited.mimeType,
            originalPath: image.originalPath ?? image.path,
            editedAt: new Date(),
          }
        : {}),
    },
  });

  await logAudit(tx, {
    action: "UPDATE",
    entity: "Ticket",
    entityId: ticket.id,
    summary: summaryOf(before.rawText) || before.senderName,
    before,
    after: ticket,
    user,
  });
  // รูปที่แก้รอบก่อน (ไม่ใช่ต้นฉบับ) ไม่มีใครใช้แล้ว
  return { stalePath: edited && image.originalPath && image.path !== image.originalPath ? image.path : null };
}

/** ข้อความที่มีแต่ยอดรวม → ต่อท้ายโพยล่าสุดของคนเดิม แล้วอ่านใหม่ (โพยข้อความยอดไม่ตรงยังนับยอดตามเดิม · โพยจากรูปยอดไม่ตรง = กลับไปรอตรวจ) */
async function attachTotal(db: PrismaClient, message: IncomingMessage): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const at = message.sentAt ?? new Date();
    const found = await tx.ticket.findFirst({
      where: {
        source: "WHATSAPP",
        senderId: message.senderId,
        createdAt: { gte: new Date(at.getTime() - TOTAL_WINDOW_MS) },
        draw: { dealerId: message.dealerId, status: "OPEN" },
      },
      orderBy: { createdAt: "desc" },
      include: { image: { select: { id: true } }, draw: { select: { drawDate: true } } },
    });
    if (!found) return { action: "skipped", reason: "not-ticket" };
    const { image, draw, ...before } = found;
    const options = {
      lakMultiplier: before.lakMultiplier,
      rules: await rulesOf(tx, message.dealerId),
      ...(await groupReadOf(tx, before.groupId)),
      drawDate: draw?.drawDate,
      allowTotalMismatch: !image,
    };
    // โพยนั้นยังไม่มีข้อความ (ถอดรหัสไม่ได้) หรือมียอดรวมอยู่แล้ว → ไม่ใช่ยอดรวมของโพยนี้
    // โพยจากรูปต่อได้แม้ยังไม่ได้อ่านรูป — ยอดรวมมักส่งตามรูปมาทันที ก่อน OCR อ่านเสร็จ
    if (isPlaceholder(before, !!image) || parseTicket(before.rawText, options).declaredTotal !== null) {
      return { action: "skipped", reason: "not-ticket" };
    }

    const text = before.rawText ? `${before.rawText}\n${message.text}` : message.text;
    const read = reread(text, options, !!image && hasIssue(before.issues, "FROM_IMAGE"), before.issues);
    if (!read) return { action: "skipped", reason: "not-ticket" };
    const ticket = await rewriteTicket(tx, before, read.fields, read.bets);

    await logAudit(tx, {
      action: "UPDATE",
      entity: "Ticket",
      entityId: ticket.id,
      summary: summaryOf(ticket.rawText),
      before,
      after: ticket,
    });

    return { action: "total-attached", ticketId: ticket.id, status: ticket.status };
  });
}

/** ลูกค้าแก้ข้อความในแชต → อ่านโพยใหม่จากข้อความที่แก้แล้ว */
export async function editMessage(db: PrismaClient, waMessageId: string, text: string): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.ticket.findUnique({
      where: { waMessageId },
      include: {
        draw: { select: { status: true, closesAt: true, dealerId: true, drawDate: true } },
        image: { select: { id: true } },
      },
    });
    if (!existing) return { action: "skipped", reason: "unknown-message" };
    const { draw, image, ...before } = existing;
    if (!acceptsTickets(draw)) return { action: "skipped", reason: "draw-closed" };

    // แก้จนไม่เหลือรายการแทง → เก็บเป็นโพยรอตรวจให้คนตัดสินใจ ไม่ลบเอง
    const options = {
      lakMultiplier: before.lakMultiplier,
      rules: await rulesOf(tx, draw.dealerId),
      ...(await groupReadOf(tx, before.groupId)),
      drawDate: draw.drawDate,
      allowTotalMismatch: !image,
    };
    const read = keepHold(readTicketText(text, options) ?? unreadable(text, before.lakMultiplier), before.issues);
    const ticket = await rewriteTicket(tx, before, read.fields, read.bets);

    await logAudit(tx, {
      action: "UPDATE",
      entity: "Ticket",
      entityId: ticket.id,
      summary: summaryOf(ticket.rawText),
      before,
      after: ticket,
    });

    return { action: "edited", ticketId: ticket.id, status: ticket.status };
  });
}

/** ลูกค้าลบข้อความในแชต ("ลบสำหรับทุกคน") → ลบโพยนั้น ถ้างวดยังเปิดรับ */
export async function revokeMessage(db: PrismaClient, waMessageId: string): Promise<IngestResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.ticket.findUnique({
      where: { waMessageId },
      include: { draw: { select: { status: true, closesAt: true } } },
    });
    if (!existing) return { action: "skipped", reason: "unknown-message" };
    const { draw, ...before } = existing;
    if (!acceptsTickets(draw)) return { action: "skipped", reason: "draw-closed" };

    // รายการแทงของโพยถูกลบตาม (onDelete: Cascade)
    await tx.ticket.delete({ where: { id: before.id } });

    await logAudit(tx, {
      action: "DELETE",
      entity: "Ticket",
      entityId: before.id,
      summary: summaryOf(before.rawText) || before.senderName,
      before,
    });

    return { action: "revoked", ticketId: before.id };
  });
}

/** ผลการอ่านที่เทียบกันได้ — ข้อความเหมือนกันแต่ผลต่างกัน = เงื่อนไขที่เปลี่ยนมีผลกับโพยนี้ */
const readKey = (read: Read | null) => (read ? JSON.stringify([read.fields, read.bets]) : "");

/** ผลที่อ่านได้ตรงกับที่เก็บไว้ในโพย (สถานะ / ปัญหา / ยอด) — ใช้ตอนไม่มีเงื่อนไขชุดเดิมให้เทียบ */
const sameAsStored = (
  ticket: { status: string; issues: Prisma.JsonValue; totalLak: Prisma.Decimal; totalThb: Prisma.Decimal; betCount: number },
  read: Read,
) =>
  ticket.status === read.fields.status &&
  JSON.stringify(ticket.issues ?? []) === JSON.stringify(read.fields.issues ?? []) &&
  Number(ticket.totalLak) === Number(read.fields.totalLak) &&
  Number(ticket.totalThb) === Number(read.fields.totalThb) &&
  ticket.betCount === read.fields.betCount;

/**
 * แม่หวยเปิดสวิตช์ "นับยอดโพยรูปอัตโนมัติ" → ปล่อยโพยที่รอตรวจเพราะสวิตช์ปิด (AI_HOLD) ในงวดที่เปิดรับ:
 * อ่านข้อความเดิมใหม่ — อ่านได้ครบ = นับยอดเลย · ยังมีบรรทัดที่อ่านไม่ออก = รอตรวจต่อ (เหลือแต่ปัญหาจริง ไม่มี AI_HOLD)
 * audit ในนามระบบเหมือน rereadTickets · คืนจำนวนโพยที่นับยอดได้
 */
export async function releaseHeldTickets(db: PrismaClient, dealerId: string): Promise<number> {
  const tickets = await db.ticket.findMany({
    where: { draw: { dealerId, status: "OPEN" }, status: "REVIEW", rawText: { not: "" } },
    include: { group: { select: GROUP_READ_SELECT }, draw: { select: { drawDate: true } } },
  });
  const held = tickets.filter((ticket) => hasIssue(ticket.issues, "AI_HOLD"));
  if (held.length === 0) return 0;
  const rules = await rulesOf(db, dealerId);

  let counted = 0;
  for (const { group, draw, ...ticket } of held) {
    const next = readTicketText(ticket.rawText, {
      lakMultiplier: ticket.lakMultiplier,
      rules,
      ...groupParseOptions(group),
      drawDate: draw?.drawDate,
      allowTotalMismatch: false,
    });
    if (!next) continue;
    await db.$transaction(async (tx) => {
      const updated = await rewriteTicket(tx, ticket, next.fields, next.bets);
      await logAudit(tx, {
        action: "UPDATE",
        entity: "Ticket",
        entityId: ticket.id,
        summary: summaryOf(ticket.rawText),
        before: ticket,
        after: updated,
      });
    });
    if (next.fields.status === "CONFIRMED") counted++;
  }
  return counted;
}

/**
 * เงื่อนไขอ่านโพยของแม่หวยเปลี่ยน (หน้า /read-rules) → อ่านโพยในงวดที่เปิดรับใหม่ด้วยเงื่อนไขชุดใหม่
 * ข้อความของโพยไม่ถูกแก้ — เงื่อนไขใช้ตอนอ่านเท่านั้น จึงเปลี่ยนกลับได้เสมอ
 *
 * อ่านใหม่: โพยรอตรวจทุกใบ + โพยที่นับยอดแล้วที่ไม่มีคนแก้/ยืนยัน (คนยืนยันแล้ว = คนตัดสินแล้ว ไม่ทับ)
 * ไม่แตะ: งวดที่ปิดแล้ว · โพยข้อความว่าง (ถอดรหัสไม่ได้ / รูปที่ยังรอ OCR) · โพยที่เงื่อนไขใหม่ทำให้ไม่เหลืออะไรเป็นโพย
 * เขียนเฉพาะโพยที่ผลการอ่านเปลี่ยนจริง และ audit ในนามระบบ (โพยจึงยังนับว่าไม่มีคนแตะ อ่านใหม่ได้อีกเมื่อเงื่อนไขเปลี่ยน)
 * คืนจำนวนโพยที่ผลเปลี่ยน
 *
 * previous = null → เทียบกับผลที่เก็บไว้แทน ใช้เมื่อตัวแยกข้อความ (parser.ts) อ่านได้มากขึ้น — `bun run tickets:reread`
 */
export async function rereadTickets(
  db: PrismaClient,
  dealerId: string,
  previous: readonly ReadRuleSpec[] | null,
  rules: readonly ReadRuleSpec[],
): Promise<number> {
  const tickets = await db.ticket.findMany({
    where: { draw: { dealerId, status: "OPEN" }, rawText: { not: "" } },
    include: { image: { select: { id: true } }, group: { select: GROUP_READ_SELECT }, draw: { select: { drawDate: true } } },
  });
  const confirmed = tickets.filter((ticket) => ticket.status === "CONFIRMED").map((ticket) => ticket.id);
  const byUser = new Set(
    confirmed.length === 0
      ? []
      : (
          await db.auditLog.findMany({
            where: { entity: "Ticket", entityId: { in: confirmed }, userId: { not: null } },
            select: { entityId: true },
          })
        ).map((row) => row.entityId),
  );

  let changed = 0;
  for (const { image, group, draw, ...ticket } of tickets) {
    if (ticket.status === "CONFIRMED" && byUser.has(ticket.id)) continue;
    const imagePending = !!image && hasIssue(ticket.issues, "FROM_IMAGE");
    const read = (list: readonly ReadRuleSpec[]) =>
      reread(
        ticket.rawText,
        {
          lakMultiplier: ticket.lakMultiplier,
          rules: list,
          ...groupParseOptions(group),
          drawDate: draw?.drawDate,
          allowTotalMismatch: !image,
        },
        imagePending,
        ticket.issues,
      );

    const next = read(rules);
    if (!next) continue;
    if (previous ? readKey(next) === readKey(read(previous)) : sameAsStored(ticket, next)) continue;

    await db.$transaction(async (tx) => {
      const updated = await rewriteTicket(tx, ticket, next.fields, next.bets);
      await logAudit(tx, {
        action: "UPDATE",
        entity: "Ticket",
        entityId: ticket.id,
        summary: summaryOf(ticket.rawText),
        before: ticket,
        after: updated,
      });
    });
    changed++;
  }
  return changed;
}

/**
 * ผู้ดูแลเปลี่ยนตั้งค่าการอ่านของกลุ่ม (สกุลเงินเริ่มต้น / 3 ตัว บน-ล่าง — group-read.ts) → อ่านโพยของกลุ่มนั้นใหม่ทันที
 * เฉพาะงวดที่ยังเปิดรับ (งวดที่ปิดแล้วยอดต้องนิ่ง) · โพยข้อความว่าง (ถอดรหัสไม่ได้) ไม่แตะ
 *  - โพยที่นับยอดแล้ว: ยังนับยอดเหมือนเดิม (นับเฉพาะบรรทัดที่อ่านได้ เหมือนคนกดยืนยัน) แต่ใช้ตั้งค่าใหม่
 *    เช่น เปลี่ยนเป็นบาท → รายการที่โพยไม่ได้ระบุสกุลเงินกลายเป็นบาท · โพยที่ระบุ ກີບ / ບາດ เองไม่เปลี่ยน
 *  - โพยรอตรวจ: อ่านใหม่ตามปกติ (อ่านได้ครบ = นับยอด) · รอรูป / AI_HOLD คงสถานะเดิม
 * audit ในนามคนที่เปลี่ยนตั้งค่า · คืนจำนวนโพยที่ผลเปลี่ยน
 */
export async function rereadGroupTickets(db: PrismaClient, groupId: string, user: AuditActor): Promise<number> {
  const group = await db.whatsappGroup.findUnique({ where: { id: groupId }, select: GROUP_READ_SELECT });
  if (!group) return 0;
  const tickets = await db.ticket.findMany({
    where: { groupId, draw: { status: "OPEN" }, rawText: { not: "" } },
    include: {
      image: { select: { id: true } },
      draw: { select: { dealerId: true, status: true, closesAt: true, drawDate: true } },
    },
  });

  const rulesByDealer = new Map<string, ReadRuleSpec[]>();
  let changed = 0;
  for (const { image, draw, ...ticket } of tickets) {
    if (!acceptsTickets(draw)) continue;
    if (!rulesByDealer.has(draw.dealerId)) rulesByDealer.set(draw.dealerId, await rulesOf(db, draw.dealerId));
    const options: ReadOptions = {
      lakMultiplier: ticket.lakMultiplier,
      rules: rulesByDealer.get(draw.dealerId),
      ...groupParseOptions(group),
      drawDate: draw.drawDate,
      allowTotalMismatch: !image,
    };
    const imagePending = !!image && hasIssue(ticket.issues, "FROM_IMAGE");
    const next =
      ticket.status === "CONFIRMED"
        ? readTicketText(ticket.rawText, options, true)
        : reread(ticket.rawText, options, imagePending, ticket.issues);
    if (!next) continue;

    const bets = await db.bet.findMany({
      where: { ticketId: ticket.id },
      orderBy: { id: "asc" },
      select: { number: true, position: true, currency: true, amount: true },
    });
    const betKey = (list: { number: string; position: string; currency: string; amount: unknown }[]) =>
      list
        .map((bet) => `${bet.number}|${bet.position}|${bet.currency}|${Number(bet.amount)}`)
        .sort()
        .join(",");
    if (sameAsStored(ticket, next) && betKey(bets) === betKey(next.bets)) continue;

    await db.$transaction(async (tx) => {
      const updated = await rewriteTicket(tx, ticket, next.fields, next.bets);
      await logAudit(tx, {
        action: "UPDATE",
        entity: "Ticket",
        entityId: ticket.id,
        summary: summaryOf(ticket.rawText),
        before: ticket,
        after: updated,
        user,
      });
    });
    changed++;
  }
  return changed;
}
