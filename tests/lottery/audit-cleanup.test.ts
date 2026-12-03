import { beforeEach, describe, expect, test } from "bun:test";
import type { PrismaClient } from "@prisma/client";

import {
  AUDIT_LOG_RETENTION_DAYS,
  maybePruneAuditLogs,
  pruneOldAuditLogs,
  resetAuditPruneSchedule,
} from "@/lottery/audit-cleanup";

describe("audit-cleanup (เก็บประวัติการใช้งานไม่เกิน 7 วัน)", () => {
  function fakeDb(rows: Array<{ id: string; createdAt: Date }>, options: { fail?: boolean } = {}) {
    let calls = 0;
    const db = {
      auditLog: {
        deleteMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => {
          calls += 1;
          if (options.fail) throw new Error("db error");
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i--) {
            if (rows[i]!.createdAt < where.createdAt.lt) rows.splice(i, 1);
          }
          return { count: before - rows.length };
        },
      },
    };
    return { db: db as unknown as PrismaClient, rows, getCalls: () => calls };
  }

  beforeEach(() => {
    resetAuditPruneSchedule();
  });

  test("ค่าเริ่มต้นคือ 7 วัน และลบเฉพาะแถวที่เก่ากว่า 7 วันออกจาก DB", async () => {
    expect(AUDIT_LOG_RETENTION_DAYS).toBe(7);

    const now = new Date("2026-12-10T12:00:00.000Z");
    const { db, rows } = fakeDb([
      { id: "old-10d", createdAt: new Date("2026-11-30T12:00:00.000Z") },
      { id: "old-7d-1ms", createdAt: new Date("2026-12-03T11:59:59.999Z") },
      { id: "exact-7d", createdAt: new Date("2026-12-03T12:00:00.000Z") },
      { id: "recent-2d", createdAt: new Date("2026-12-08T12:00:00.000Z") },
    ]);

    const deleted = await pruneOldAuditLogs(db, { now });

    expect(deleted).toBe(2);
    expect(rows.map((row) => row.id)).toEqual(["exact-7d", "recent-2d"]);
  });

  test("maybePruneAuditLogs รันอย่างมาก 1 ครั้งต่อช่วงเวลา และลองใหม่ได้ถ้าครั้งก่อนพัง", async () => {
    const start = new Date("2026-12-10T12:00:00.000Z");

    // ครั้งแรกล้มเหลว → ต้องไม่จำว่าทำแล้ว เพื่อให้รอบถัดไปลองใหม่ได้
    const failing = fakeDb([], { fail: true });
    await expect(maybePruneAuditLogs(failing.db, { now: start })).rejects.toThrow("db error");

    const { db, getCalls } = fakeDb([
      { id: "old-1", createdAt: new Date("2026-12-01T00:00:00.000Z") },
      { id: "old-2", createdAt: new Date("2026-12-04T00:00:00.000Z") },
    ]);

    expect(await maybePruneAuditLogs(db, { now: start })).toBe(1);
    expect(getCalls()).toBe(1);

    // ผ่านไป 1 ชั่วโมง → ข้าม ไม่ยิง DB ซ้ำ
    const oneHourLater = new Date(start.getTime() + 60 * 60 * 1000);
    expect(await maybePruneAuditLogs(db, { now: oneHourLater })).toBe(0);
    expect(getCalls()).toBe(1);

    // ผ่านไปครบ 24 ชั่วโมง → รันรอบใหม่
    const nextDay = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    expect(await maybePruneAuditLogs(db, { now: nextDay })).toBe(1);
    expect(getCalls()).toBe(2);
  });
});
