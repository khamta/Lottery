import { parseTicket, type Currency, type ParsedBet, type ParsedTicket, type ParseIssue, type ParseOptions } from "./parser";
import type { ReadRuleSpec } from "./read-rules";

/** ตัวคูณกีบของลูกค้า + เงื่อนไขอ่านโพยของแม่หวย (ไม่ระบุ = ไม่มีเงื่อนไขเพิ่ม) + ตั้งค่าของกลุ่ม WhatsApp (group-read.ts) */
export type ReadOptions = Pick<ParseOptions, "threeDigitBottom" | "defaultCurrency"> & {
  lakMultiplier: number;
  rules?: readonly ReadRuleSpec[];
};

export type TicketStatusValue = "CONFIRMED" | "REVIEW";

export type TicketSummary = {
  status: TicketStatusValue;
  /** รายการที่นับยอด — โพยสถานะ REVIEW ยังไม่นับ จึงว่าง */
  bets: ParsedBet[];
  issues: ParseIssue[];
  betCount: number;
  totalLak: number;
  totalThb: number;
};

const sumOf = (bets: ParsedBet[], currency: Currency) =>
  bets.reduce((sum, bet) => (bet.currency === currency ? sum + bet.amount : sum), 0);

/** ข้อความนี้เป็นโพยหรือไม่ — ข้อความคุยทั่วไปและข้อความที่มีแต่ยอดรวมไม่นับ */
export function isTicketMessage(parsed: ParsedTicket) {
  return parsed.bets.length > 0 || parsed.issues.length > 0;
}

/** ปัญหาที่ทำให้โพยต้องรอตรวจก่อนนับยอด — ยอดรวมที่ลูกค้าแจ้งไม่ตรง (TOTAL_MISMATCH) ไม่บล็อก (แจ้งเตือนไว้ใน issues แต่นับยอดเลย) */
export function hasBlockingIssues(parsed: ParsedTicket) {
  return parsed.issues.some((issue) => issue.code !== "TOTAL_MISMATCH");
}

/**
 * ผลการแยกข้อความ → สถานะและยอดของโพย
 * อ่านได้ครบทุกบรรทัด = CONFIRMED (ยอดรวมที่แจ้งไม่ตรงยังนับยอดเลย แต่เก็บ TOTAL_MISMATCH ไว้แจ้งเตือน)
 * มีบรรทัดที่อ่านไม่ออก = REVIEW (ยังไม่นับยอด)
 * force = คนตรวจยืนยันให้นับเฉพาะบรรทัดที่อ่านได้
 */
export function summarizeTicket(parsed: ParsedTicket, force = false): TicketSummary {
  const confirmed = parsed.bets.length > 0 && (!hasBlockingIssues(parsed) || force);
  const bets = confirmed ? parsed.bets : [];

  return {
    status: confirmed ? "CONFIRMED" : "REVIEW",
    bets,
    issues: parsed.issues,
    betCount: bets.length,
    totalLak: sumOf(bets, "LAK"),
    totalThb: sumOf(bets, "THB"),
  };
}

/**
 * ข้อความ → ค่าที่จะเขียนลงตาราง tickets / bets — ทางเดียวที่ใช้ทั้งหน้าคีย์โพยและบอท WhatsApp
 * คืน null เมื่อข้อความไม่ใช่โพย
 */
export function readTicketText(text: string, options: ReadOptions, force = false) {
  const { lakMultiplier } = options;
  const parsed = parseTicket(text, options);
  if (!isTicketMessage(parsed)) return null;
  const summary = summarizeTicket(parsed, force);

  return {
    fields: {
      status: summary.status,
      rawText: text,
      lakMultiplier,
      issues: summary.issues,
      totalLak: summary.totalLak,
      totalThb: summary.totalThb,
      betCount: summary.betCount,
    },
    bets: summary.bets.map(({ number, digits, position, currency, amount }) => ({
      number,
      digits,
      position,
      currency,
      amount,
    })),
  };
}

/** ค่าที่จะเขียนลงตาราง tickets / bets */
export type TicketRecord = NonNullable<ReturnType<typeof readTicketText>>;

/**
 * โพยจากรูปที่ยังไม่ได้ข้อความจาก OCR (รอคิว / อ่านไม่ได้ / อ่านแล้วไม่มีอะไรเป็นโพย) → ค่าที่จะเขียนลงตาราง tickets
 * รอตรวจและยังไม่นับยอด โดยมี issue FROM_IMAGE บอกว่ายังรอรูปอยู่ — ข้อความ (คำบรรยายรูป) ว่างได้
 * OCR อ่านได้แล้วใช้ readTicketText ตามข้อความปกติ (ดู applyOcr ใน ingest.ts)
 */
export function readImageTicketText(text: string, options: ReadOptions): TicketRecord {
  const { lakMultiplier } = options;
  const parsed = parseTicket(text, options);
  return {
    fields: {
      status: "REVIEW",
      rawText: text,
      lakMultiplier,
      issues: [{ code: "FROM_IMAGE", line: 0, text: "" }, ...parsed.issues],
      totalLak: 0,
      totalThb: 0,
      betCount: 0,
    },
    bets: [],
  };
}

/** โพยที่ AI อ่านครบแล้วแต่แม่หวยปิด "นับยอดอัตโนมัติ" — รอคนตรวจ ยังไม่นับยอด มี issue AI_HOLD บอกเหตุ */
export function holdForReview(read: TicketRecord): TicketRecord {
  if (read.fields.status !== "CONFIRMED") return read;
  return {
    fields: {
      ...read.fields,
      status: "REVIEW",
      issues: [{ code: "AI_HOLD", line: 0, text: "" }, ...read.fields.issues],
      totalLak: 0,
      totalThb: 0,
      betCount: 0,
    },
    bets: [],
  };
}

/**
 * ข้อความที่ AI อ่านจากรูป → ค่าที่จะเขียนลงตาราง · null = ไม่ใช่โพย
 * autoCount = สวิตช์ "นับยอดอัตโนมัติ" ของแม่หวย (dealers.aiAutoCount — หน้าโพย)
 *   เปิด  อ่านได้ครบทุกบรรทัด = นับยอดเลย · มีบรรทัดที่อ่านไม่ออก = รอตรวจ
 *   ปิด   รอคนตรวจทุกใบ — นับยอดเมื่อกดบันทึกในหน้าตรวจโพย
 */
export function readAiTicketText(text: string, options: ReadOptions, autoCount: boolean): TicketRecord | null {
  const read = readTicketText(text, options);
  return read && !autoCount ? holdForReview(read) : read;
}
