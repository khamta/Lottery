import type { PrismaClient } from "@prisma/client";

/** เก็บประวัติการใช้งานระบบ (audit_logs) ไว้ 7 วัน — เก่ากว่านี้ลบทิ้งจากฐานข้อมูลอัตโนมัติ */
export const AUDIT_LOG_RETENTION_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** ความถี่ในการลบประวัติการใช้งานเก่า (วันละครั้ง) */
export const AUDIT_PRUNE_INTERVAL_MS = DAY_MS;

/**
 * ลบประวัติการใช้งานระบบ (audit_logs) ที่เก่ากว่า `retentionDays` วันออกจากฐานข้อมูล
 * ใช้ index บน `audit_logs.createdAt` ที่มีอยู่แล้ว
 */
export async function pruneOldAuditLogs(
  db: PrismaClient,
  options: { retentionDays?: number; now?: Date } = {},
): Promise<number> {
  const retentionDays = options.retentionDays ?? AUDIT_LOG_RETENTION_DAYS;
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);

  const { count } = await db.auditLog.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return count;
}

let lastPrunedAt = 0;

/** ใช้ในเทสต์เพื่อรีเซ็ตเวลารันล่าสุด */
export function resetAuditPruneSchedule() {
  lastPrunedAt = 0;
}

/**
 * เรียก `pruneOldAuditLogs` อย่างมากวันละครั้งต่อโปรเซส — ใช้ฝั่งหน้าเว็บเผื่อบอทไม่ได้ทำงานอยู่
 */
export async function maybePruneAuditLogs(
  db: PrismaClient,
  options: { retentionDays?: number; now?: Date; minIntervalMs?: number } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const minIntervalMs = options.minIntervalMs ?? AUDIT_PRUNE_INTERVAL_MS;
  if (lastPrunedAt > 0 && now.getTime() - lastPrunedAt < minIntervalMs) return 0;

  const previous = lastPrunedAt;
  lastPrunedAt = now.getTime();
  try {
    return await pruneOldAuditLogs(db, { retentionDays: options.retentionDays, now });
  } catch (error) {
    lastPrunedAt = previous;
    throw error;
  }
}
