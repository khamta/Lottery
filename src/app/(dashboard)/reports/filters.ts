import type { Prisma } from "@prisma/client";

/**
 * ตัวกรองเลขที่แทงของหน้ารายงาน (?number=) — แยกจาก page.tsx ให้เทสต์ได้โดยไม่ต้องมีฐานข้อมูล
 * รับตัวเลข 1–3 หลัก (คงศูนย์นำหน้า เช่น "5", "05", "243") · ค่าอื่น = "" (ไม่กรอง)
 */
export function parseReportNumber(value: string | undefined): string {
  const text = (value ?? "").trim().slice(0, 10);
  return /^\d{1,3}$/.test(text) ? text : "";
}

/** ตรวจว่าเลขที่แทงตรงกับคำค้นไหม (ตารางเลข 2 ตัว / 3 ตัว / เกินอั้น / ถูกรางวัล) */
export function matchesReportNumber(number: string, query: string): boolean {
  return !query || number.includes(query);
}

/**
 * เงื่อนไขโพยที่แทงเลขนี้ (ใช้ในรายงานตามบิลและตามลูกค้า)
 * 2–3 หลัก = ตรงเลขและจำนวนหลักเป๊ะ (เช่น "23" ไม่ปน "123") · 1 หลัก = มีเลขนี้ในเลขที่แทง
 */
export function reportNumberTicketWhere(query: string): Prisma.TicketWhereInput | undefined {
  if (!query) return undefined;
  if (query.length === 1) return { bets: { some: { number: { contains: query } } } };
  return { bets: { some: { number: query, digits: query.length } } };
}

/** รวมเงื่อนไข where ของโพยหลายตัว (เช่น กลุ่ม + เลขที่แทง) — ไม่มีเงื่อนไขคืน undefined */
export function combineTicketWhere(
  ...wheres: Array<Prisma.TicketWhereInput | undefined>
): Prisma.TicketWhereInput | undefined {
  const active = wheres.filter((item): item is Prisma.TicketWhereInput => !!item);
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  return { AND: active };
}
