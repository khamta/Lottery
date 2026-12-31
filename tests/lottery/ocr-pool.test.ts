import { describe, expect, test } from "bun:test";

import { OcrPool } from "@/lottery/ocr-pool";
import { parseRetryAfterMs } from "@/lottery/ollama";

describe("OcrPool — กระจายโหลดข้ามบัญชี (Least-in-flight + Round-Robin)", () => {
  const accounts = [{ id: "a" }, { id: "b" }, { id: "c" }];

  test("งานค้างเท่ากัน → หมุนเวียน round-robin ไม่ยิงอัดบัญชีแรกบัญชีเดียว", () => {
    const pool = new OcrPool({ maxConcurrency: 10 });

    expect(pool.orderAccounts(accounts).map((acc) => acc.id)).toEqual(["a", "b", "c"]);
    expect(pool.orderAccounts(accounts).map((acc) => acc.id)).toEqual(["b", "c", "a"]);
    expect(pool.orderAccounts(accounts).map((acc) => acc.id)).toEqual(["c", "a", "b"]);
  });

  test("บัญชีที่งานค้างน้อยกว่าได้งานก่อน (least-in-flight)", () => {
    const pool = new OcrPool({ maxConcurrency: 10 });
    pool.begin("a");
    pool.begin("a");
    pool.begin("b");

    // c=0, b=1, a=2
    expect(pool.orderAccounts(accounts).map((acc) => acc.id)).toEqual(["c", "b", "a"]);

    pool.end("a");
    pool.end("a");
    // ตอนนี้ a=0, c=0, b=1 → b ต้องอยู่ท้ายสุด
    const ordered = pool.orderAccounts(accounts).map((acc) => acc.id);
    expect(ordered[2]).toBe("b");
  });

  test("บัญชีฟรี (free: true) ยังอยู่หน้าสุดตามพฤติกรรมเดิม ส่วนบัญชีเสียเงินกระจายโหลดปกติ", () => {
    const pool = new OcrPool({ maxConcurrency: 10 });
    const mixed = [{ id: "free", free: true }, { id: "paid-1" }, { id: "paid-2" }];

    expect(pool.orderAccounts(mixed).map((acc) => acc.id)).toEqual(["free", "paid-1", "paid-2"]);
    expect(pool.orderAccounts(mixed).map((acc) => acc.id)).toEqual(["free", "paid-2", "paid-1"]);
  });
});

describe("OcrPool — จัดการ 429 แบบ Exponential Backoff และ Adaptive Concurrency", () => {
  test("429 ติดต่อกัน → พัก 3 วิ → 6 วิ → 12 วิ → 24 วิ → 48 วิ → สูงสุด 60 วิ และรีเซ็ตเมื่อสำเร็จ", () => {
    const pool = new OcrPool({ maxConcurrency: 20, baseBackoffMs: 3_000, maxBackoffMs: 60_000 });

    expect(pool.recordRateLimit("a", undefined, 1_000).cooldownMs).toBe(3_000);
    expect(pool.recordRateLimit("a", undefined, 5_000).cooldownMs).toBe(6_000);
    expect(pool.recordRateLimit("a", undefined, 12_000).cooldownMs).toBe(12_000);
    expect(pool.recordRateLimit("a", undefined, 25_000).cooldownMs).toBe(24_000);
    expect(pool.recordRateLimit("a", undefined, 50_000).cooldownMs).toBe(48_000);
    expect(pool.recordRateLimit("a", undefined, 100_000).cooldownMs).toBe(60_000);

    // บัญชีอื่นยังเริ่มที่ 3 วิ ไม่โดนลากไปด้วย
    expect(pool.recordRateLimit("b", undefined, 100_000).cooldownMs).toBe(3_000);

    // อ่านสำเร็จ → รีเซ็ต streak ของบัญชี a
    pool.recordSuccess("a");
    expect(pool.recordRateLimit("a", undefined, 200_000).cooldownMs).toBe(3_000);
  });

  test("เคารพ Retry-After จากเซิร์ฟเวอร์ถ้ามากกว่า backoff (แต่ไม่เกินเพดาน 60 วิ)", () => {
    const pool = new OcrPool({ maxConcurrency: 10, baseBackoffMs: 3_000, maxBackoffMs: 60_000 });

    expect(pool.recordRateLimit("a", 15_000, 0).cooldownMs).toBe(15_000);
    expect(pool.recordRateLimit("b", 120_000, 0).cooldownMs).toBe(60_000);
  });

  test("ลด concurrency เหลือ 70% เมื่อเจอ 429 (ไม่เกิน 1 ครั้งต่อ throttleWindow) แล้วค่อยเพิ่มกลับทีละ +1 เมื่อสำเร็จต่อเนื่อง", () => {
    const pool = new OcrPool({ maxConcurrency: 10, throttleWindowMs: 3_000 });

    // เจอ 429 หลายใบพร้อมกันในช่วง 3 วิ → ลดแค่ครั้งเดียว (10 → 7) ไม่ร่วงเหลือ 1
    const d1 = pool.recordRateLimit("a", undefined, 1_000);
    const d2 = pool.recordRateLimit("a", undefined, 1_200);
    expect(d1).toMatchObject({ throttled: true, concurrency: 7 });
    expect(d2).toMatchObject({ throttled: false, concurrency: 7 });

    // สำเร็จ 6 ครั้งยังไม่เพิ่ม · ครั้งที่ 7 (= concurrency ปัจจุบัน) เพิ่มเป็น 8
    for (let i = 0; i < 6; i++) {
      expect(pool.recordSuccess("a")).toEqual({ rampedUp: false, concurrency: 7 });
    }
    expect(pool.recordSuccess("a")).toEqual({ rampedUp: true, concurrency: 8 });
  });

  test("rateLimitRetryDelay ใส่ jitter กันทุกใบตื่นพร้อมกัน", () => {
    const pool = new OcrPool({ maxConcurrency: 10, random: () => 0.5 });

    expect(pool.rateLimitRetryDelay(5_000, 1_000)).toBe(4_000 + 750);
    expect(pool.rateLimitRetryDelay(1_000, 1_000)).toBe(1_000 + 750);
  });
});

describe("parseRetryAfterMs — แปลง header Retry-After", () => {
  test("รับได้ทั้งตัวเลขวินาทีและ HTTP-date", () => {
    expect(parseRetryAfterMs("5")).toBe(5_000);
    expect(parseRetryAfterMs("2.5")).toBe(2_500);
    expect(parseRetryAfterMs("Thu, 31 Dec 2026 03:00:10 GMT", Date.parse("Thu, 31 Dec 2026 03:00:00 GMT"))).toBe(10_000);
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("invalid")).toBeUndefined();
  });
});
