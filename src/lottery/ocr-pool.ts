/**
 * ตัวจัดคิวและกระจายโหลดข้ามบัญชี AI สำหรับบอทอ่านรูป (worker/ocr.ts)
 * แยกออกมาเป็นลอจิกบริสุทธิ์ (ไม่ผูกกับฐานข้อมูล) เพื่อให้เทสต์ได้ครบทุกกรณี:
 *
 *   1. กระจายโหลดข้ามบัญชี (Least-in-flight + Round-Robin):
 *      บัญชีที่กำลังอ่านอยู่น้อยสุดได้งานก่อน — เท่ากันให้หมุนเวียน (round-robin) ไม่ยิงอัดบัญชีแรกบัญชีเดียว
 *      (บัญชีฟรีจาก env ที่มีธง free: true ยังอยู่หน้าสุดตามพฤติกรรมเดิม)
 *   2. จัดการ 429 (Rate Limit) แบบ Exponential Backoff รายบัญชี:
 *      3 วิ → 6 วิ → 12 วิ → 24 วิ → สูงสุด 60 วิ (หรือใช้ Retry-After จากเซิร์ฟเวอร์ถ้าสูงกว่า)
 *      อ่านสำเร็จเมื่อไหร่รีเซ็ต streak ของบัญชีนั้นทันที · ไม่หยุดบัญชี 2 นาทีเหมือน outage
 *   3. ปรับจำนวนอ่านพร้อมกันอัตโนมัติ (Adaptive Concurrency — AIMD):
 *      ชน 429 → ลดความเร็วลงเหลือ 70% (ลดได้ไม่เกิน 1 ครั้งต่อรอบ throttleWindowMs กันร่วงเหลือ 1 ในวินาทีเดียว)
 *      อ่านสำเร็จต่อเนื่องครบ effectiveConcurrency รูป → ค่อย ๆ เพิ่มกลับทีละ +1 จนถึงเพดาน maxConcurrency
 */

export type PoolAccount = { id: string; free?: boolean };

export type OcrPoolOptions = {
  /** เพดานจำนวนรูปที่อ่านพร้อมกัน (จาก OCR_CONCURRENCY) */
  maxConcurrency: number;
  /** เวลาพักขั้นต่ำเมื่อเจอ 429 ครั้งแรก (ms) */
  baseBackoffMs?: number;
  /** เพดานเวลาพัก 429 (ms) */
  maxBackoffMs?: number;
  /** ช่วงเวลาขั้นต่ำระหว่างการลด concurrency แต่ละครั้ง (ms) */
  throttleWindowMs?: number;
  /** ฟังก์ชันสุ่ม [0, 1) สำหรับ jitter (inject ได้ในเทสต์) */
  random?: () => number;
};

export type RateLimitDecision = {
  cooldownMs: number;
  until: number;
  streak: number;
  /** ลด effectiveConcurrency ลงในครั้งนี้หรือไม่ */
  throttled: boolean;
  concurrency: number;
};

const DEFAULT_BASE_BACKOFF_MS = 3_000;
const DEFAULT_MAX_BACKOFF_MS = 60_000;
const DEFAULT_THROTTLE_WINDOW_MS = 3_000;
const MIN_RATE_RETRY_MS = 1_000;
const RATE_RETRY_JITTER_MS = 1_500;

export class OcrPool {
  readonly maxConcurrency: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly throttleWindowMs: number;
  private readonly random: () => number;

  private _concurrency: number;
  private lastThrottleAt = -Infinity;
  private successesSinceAdjust = 0;
  private rrCursor = 0;

  /** จำนวนงานที่กำลังยิงอยู่ต่อบัญชี */
  private readonly inFlight = new Map<string, number>();
  /** จำนวน 429 ติดต่อกันต่อบัญชี (รีเซ็ตเมื่ออ่านสำเร็จ) */
  private readonly rateStreak = new Map<string, number>();

  constructor(options: OcrPoolOptions) {
    this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency));
    this._concurrency = this.maxConcurrency;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.throttleWindowMs = options.throttleWindowMs ?? DEFAULT_THROTTLE_WINDOW_MS;
    this.random = options.random ?? Math.random;
  }

  /** จำนวนรูปที่ควรอ่านพร้อมกัน ณ ตอนนี้ (ไม่เกิน maxConcurrency) */
  get concurrency(): number {
    return this._concurrency;
  }

  /** จำนวนงานที่กำลังยิงอยู่ในบัญชีนี้ */
  inFlightOf(accountId: string): number {
    return this.inFlight.get(accountId) ?? 0;
  }

  /** เริ่มยิงคำขอไปยังบัญชีนี้ */
  begin(accountId: string): void {
    this.inFlight.set(accountId, this.inFlightOf(accountId) + 1);
  }

  /** จบคำขอจากบัญชีนี้ (ไม่ว่าสำเร็จหรือพัง) */
  end(accountId: string): void {
    const next = this.inFlightOf(accountId) - 1;
    if (next <= 0) this.inFlight.delete(accountId);
    else this.inFlight.set(accountId, next);
  }

  /**
   * เรียงบัญชีสำหรับยิงรูปถัดไป:
   * - บัญชีฟรี (free: true) อยู่ก่อนตามพฤติกรรมเดิม
   * - บัญชีเสียเงินเรียงตามงานค้างน้อยสุดก่อน (least-in-flight) เท่ากันหมุนเวียนแบบ round-robin
   */
  orderAccounts<T extends PoolAccount>(accounts: readonly T[]): T[] {
    if (accounts.length <= 1) return [...accounts];
    const free = accounts.filter((account) => account.free);
    const paid = accounts.filter((account) => !account.free);
    if (paid.length <= 1) return [...free, ...paid];

    const offset = this.rrCursor++ % paid.length;
    const rotated = [...paid.slice(offset), ...paid.slice(0, offset)];
    // Array.prototype.sort ใน JS/Bun เป็น stable sort → งานค้างเท่ากันจะคงลำดับที่หมุนไว้
    rotated.sort((a, b) => this.inFlightOf(a.id) - this.inFlightOf(b.id));
    return [...free, ...rotated];
  }

  /** อ่านสำเร็จบนบัญชีนี้ → รีเซ็ต streak 429 และค่อย ๆ เพิ่มความเร็วกลับถ้าเคยถูกลด */
  recordSuccess(accountId: string): { rampedUp: boolean; concurrency: number } {
    this.rateStreak.delete(accountId);
    if (this._concurrency >= this.maxConcurrency) {
      this.successesSinceAdjust = 0;
      return { rampedUp: false, concurrency: this._concurrency };
    }
    this.successesSinceAdjust++;
    if (this.successesSinceAdjust >= this._concurrency) {
      this._concurrency = Math.min(this.maxConcurrency, this._concurrency + 1);
      this.successesSinceAdjust = 0;
      return { rampedUp: true, concurrency: this._concurrency };
    }
    return { rampedUp: false, concurrency: this._concurrency };
  }

  /**
   * เจอ 429 บนบัญชีนี้ → คำนวณเวลาพักสั้นแบบ exponential backoff (เคารพ Retry-After) + ลด concurrency ลงชั่วคราว
   */
  recordRateLimit(accountId: string, retryAfterMs?: number, now = Date.now()): RateLimitDecision {
    const streak = (this.rateStreak.get(accountId) ?? 0) + 1;
    this.rateStreak.set(accountId, streak);

    const expMs = Math.min(this.maxBackoffMs, this.baseBackoffMs * 2 ** (streak - 1));
    const hintedMs = retryAfterMs !== undefined && retryAfterMs > 0 ? Math.min(this.maxBackoffMs, retryAfterMs) : 0;
    const cooldownMs = Math.max(expMs, hintedMs);
    const until = now + cooldownMs;

    let throttled = false;
    if (this._concurrency > 1 && now - this.lastThrottleAt >= this.throttleWindowMs) {
      this._concurrency = Math.max(1, Math.floor(this._concurrency * 0.7));
      this.lastThrottleAt = now;
      this.successesSinceAdjust = 0;
      throttled = true;
    }

    return { cooldownMs, until, streak, throttled, concurrency: this._concurrency };
  }

  /** ล้าง streak เมื่อผู้ดูแลรีเซ็ตสถานะบัญชีจากหน้าเว็บ */
  resetAccount(accountId: string): void {
    this.rateStreak.delete(accountId);
  }

  /** คำนวณเวลารอลองใหม่เมื่อทุกบัญชีติด 429 — ใส่ jitter กันทุกใบตื่นพร้อมกันในมิลลิวินาทีเดียว */
  rateLimitRetryDelay(earliestUntil: number, now = Date.now()): number {
    const base = Math.max(MIN_RATE_RETRY_MS, earliestUntil - now);
    const jitter = Math.floor(this.random() * RATE_RETRY_JITTER_MS);
    return base + jitter;
  }
}
