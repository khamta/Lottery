import type { OverLimitRow } from "./report";

/** ข้อมูลเลขเกินเพดานอั้นของงวดที่เปิดรับอยู่ — ใช้แสดงป๊อปอัพเตือนในระบบ */
export type DrawOverLimitAlert = {
  drawId: string;
  drawName: string;
  items: OverLimitRow[];
};

/** แผนที่จำรายการที่ผู้ใช้กดรับทราบแล้ว: key → ส่วนเกินล่าสุดตอนที่รับทราบ */
export type AckMap = Record<string, number>;

/** ชื่อ event ที่ยิงเมื่อมีการบันทึกโพยหรือแก้เพดาน เพื่อให้ป๊อปอัพตรวจซ้ำทันทีโดยไม่ต้องรอรอบ */
export const OVER_LIMIT_CHECK_EVENT = "lottery:check-over-limits";

/** รอบตรวจอัตโนมัติขณะแท็บเปิดอยู่ (มิลลิวินาที) — จับโพยที่บอท WhatsApp / OCR นำเข้าเบื้องหลัง */
export const OVER_LIMIT_POLL_MS = 15_000;

/** คีย์เฉพาะของแต่ละรายการเกินอั้นในงวด */
export function overLimitKey(drawId: string, item: Pick<OverLimitRow, "digits" | "number" | "position" | "currency">) {
  return `${drawId}|${item.digits}|${item.number}|${item.position}|${item.currency}`;
}

/**
 * กรองเฉพาะงวดที่มีรายการเกินอั้นใหม่ หรือรายการเดิมที่ยอดส่วนเกินเพิ่มขึ้นจากตอนที่ผู้ใช้กดรับทราบแล้ว
 * ถ้าทุกตัวถูกรับทราบไว้แล้วและยอดเกินไม่เพิ่ม → คืน [] (ไม่เด้งซ้ำให้รำคาญ)
 */
export function findUnacknowledgedAlerts(draws: DrawOverLimitAlert[], ack: AckMap): DrawOverLimitAlert[] {
  const result: DrawOverLimitAlert[] = [];
  for (const draw of draws) {
    const items = draw.items.filter((item) => {
      const seenExcess = ack[overLimitKey(draw.drawId, item)];
      return seenExcess === undefined || item.excess > seenExcess;
    });
    if (items.length > 0) result.push({ ...draw, items });
  }
  return result;
}

/** สร้าง AckMap ใหม่จากรายการเกินอั้นปัจจุบันทั้งหมด (ตัดคีย์ของรายการที่ไม่เกินแล้วทิ้ง — ถ้ากลับมาเกินอีกจะเด้งใหม่) */
export function buildAckMap(draws: DrawOverLimitAlert[]): AckMap {
  const next: AckMap = {};
  for (const draw of draws) {
    for (const item of draw.items) {
      next[overLimitKey(draw.drawId, item)] = item.excess;
    }
  }
  return next;
}

/** ตัดคีย์ที่ไม่ได้เกินอั้นแล้วออกจาก AckMap ปัจจุบัน (คงค่าที่ผู้ใช้รับทราบไว้สำหรับรายการที่ยังเกินอยู่) */
export function pruneAckMap(ack: AckMap, draws: DrawOverLimitAlert[]): AckMap {
  const active = new Set<string>();
  for (const draw of draws) {
    for (const item of draw.items) active.add(overLimitKey(draw.drawId, item));
  }
  const next: AckMap = {};
  for (const [key, value] of Object.entries(ack)) {
    if (active.has(key)) next[key] = value;
  }
  return next;
}

/** แจ้งให้ตัวเฝ้าดูเลขเกินอั้นตรวจทันที (เรียกหลังบันทึกโพยหรือแก้เพดานสำเร็จ) */
export function triggerOverLimitCheck() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OVER_LIMIT_CHECK_EVENT));
  }
}
