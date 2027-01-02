/**
 * คิวอ่านรูปโพยของบอท — รูปถูกบันทึกเป็นไฟล์และเข้าตารางแล้ว (ingestImage) คิวนี้ค่อยอ่านทีละรูป
 *
 *   ไฟล์รูปใน uploads (path ใน ticket_images) → AI (src/lottery/image-ai.ts) ได้ข้อความโพยตรง ๆ
 *     → applyOcr (ตัวแยกข้อความชุดเดียวกับข้อความปกติ)
 *
 * อ่านรูปด้วย AI (Claude และ/หรือ Ollama Cloud):
 *   - บัญชี AI จัดการได้หลายบัญชีในตาราง ai_accounts (หน้า /ai-accounts) — เรียงตาม priority
 *   - ถ้าผู้ให้บริการไหนยังไม่มีบัญชีในตาราง จะใช้ค่าจาก env (ANTHROPIC_API_KEY / OLLAMA_API_KEY / OLLAMA_FREE_API_KEY) แทนให้อัตโนมัติ
 *   - แม่หวยเลือกรุ่นหลัก + บัญชีหลัก และรุ่นอ่านซ้ำ + บัญชีอ่านซ้ำเองได้ที่หน้าแม่หวย — มีผลกับรูปถัดไปทันที ไม่ต้องรีสตาร์ตบอท
 *   - ถ้าบัญชีที่ใช้อยู่เครดิตหมด / key ใช้ไม่ได้ (402 / billing / quota) → พักบัญชีนั้น (30 นาที + บันทึกสถานะลงตาราง)
 *     แล้วสลับไปใช้บัญชีอื่นของผู้ให้บริการเดียวกันที่ยังใช้ได้ตามลำดับ priority อัตโนมัติทันทีในรูปเดียวกัน
 *   - ถ้าทุกบัญชีของผู้ให้บริการหลักถูกพักอยู่ → ให้รุ่นอ่านซ้ำของอีกผู้ให้บริการอ่านแทน · ไม่เหลือรุ่นเลย = ค้าง PENDING รอพักเสร็จ
 *   - รีเซ็ตสถานะบัญชีจากหน้า /ai-accounts หลังเติมเครดิตแล้ว → บอทกลับมาใช้บัญชีนั้นทันทีในรอบถัดไป
 */
import Anthropic from "@anthropic-ai/sdk";

import { prisma } from "@/lib/prisma";
import {
  AI_PROVIDER_LABELS,
  dbProviderToAi,
  providerOf,
  resolveOcrModels,
  type AiProvider,
  type OcrModels,
} from "@/lottery/ai-models";
import {
  AI_MODEL,
  AI_STRONG_MODEL,
  aiFailure,
  readSlipImage,
  retryAfterMsOf,
  unusableModel,
  type AiAccountClient,
  type AiFailure,
  type AiRead,
  type SlipFewShotExample,
} from "@/lottery/image-ai";
import { loadFewShotExamples } from "@/lottery/ai-training";
import { readTicketImage } from "@/lottery/image-store";
import { applyOcr } from "@/lottery/ingest";
import { OcrPool } from "@/lottery/ocr-pool";
import { createOllamaClient } from "@/lottery/ollama";

const ENV_CLAUDE_ID = "env:claude";
const ENV_OLLAMA_ID = "env:ollama";
const ENV_OLLAMA_FREE_ID = "env:ollama-free";

const ollamaOf = (key: string | undefined, host?: string | null) =>
  key ? createOllamaClient(key, host || process.env.OLLAMA_HOST || undefined) : null;

/** บัญชีสำรองจาก env — ใช้เฉพาะผู้ให้บริการที่ยังไม่มีบัญชีที่เปิดใช้งานในตาราง ai_accounts */
function buildEnvAccounts(): AiAccountClient[] {
  const list: AiAccountClient[] = [];
  if (process.env.ANTHROPIC_API_KEY) {
    list.push({
      id: ENV_CLAUDE_ID,
      name: "Claude (env)",
      provider: "claude",
      claude: new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }),
    });
  }
  const ollamaFree = ollamaOf(process.env.OLLAMA_FREE_API_KEY);
  const ollamaPaid = ollamaOf(process.env.OLLAMA_API_KEY);
  if (ollamaFree) {
    list.push({ id: ENV_OLLAMA_FREE_ID, name: "Ollama Free (env)", provider: "ollama", ollama: ollamaFree, free: true });
  }
  if (ollamaPaid) {
    list.push({ id: ENV_OLLAMA_ID, name: "Ollama (env)", provider: "ollama", ollama: ollamaPaid });
  }
  return list;
}

const envAccounts = buildEnvAccounts();
/** cache SDK client ของบัญชีในตาราง ตาม id + apiKey + host (แก้ key/host แล้วสร้างใหม่ทันที) */
const dbClientCache = new Map<string, { fingerprint: string; client: AiAccountClient }>();
/** จำค่า pausedUntil ล่าสุดจากตาราง — ถ้าผู้ดูแลกดรีเซ็ตเป็น null จะล้างสถานะพักในหน่วยความจำด้วย */
const lastDbPaused = new Map<string, number | null>();

/** จำนวนรูปที่อ่านพร้อมกันสูงสุด (ปรับลดลงอัตโนมัติชั่วคราวเมื่อชน 429 แล้วค่อยเพิ่มกลับ) */
const CONCURRENCY = Math.max(1, Number(process.env.OCR_CONCURRENCY) || 4);
const pool = new OcrPool({ maxConcurrency: CONCURRENCY });
const AUTO = AI_STRONG_MODEL && AI_STRONG_MODEL !== AI_MODEL ? `${AI_MODEL} → ${AI_STRONG_MODEL}` : AI_MODEL;
/** บัญชีใช้ไม่ได้ → พักไว้เท่านี้ก่อนลองใหม่ (เครดิตหมด/key ผิดต้องรอคนแก้ จึงพักนานกว่า · 429 ใช้ exponential backoff แยกต่างหาก) */
const PAUSE_MS: Record<"account" | "outage", number> = { account: 30 * 60 * 1000, outage: 2 * 60 * 1000 };
/** cache รายการบัญชีจากฐานข้อมูลสั้น ๆ — ไม่ยิง query ซ้ำเมื่อรูปเข้าพร้อมกันหลายใบ แต่ยังรับค่าใหม่จากหน้าเว็บภายในไม่กี่วินาที */
const ACCOUNTS_TTL_MS = 5_000;

/** AI ติดต่อไม่ได้ชั่วคราว → รอเท่านี้แล้วลองใหม่ */
const RETRY_MS = 30_000;
/** ลองครบเท่านี้แล้วยังไม่ได้ → อ่านไม่ได้ ให้คนดูรูปแล้วพิมพ์เอง (ราว 10 นาที) — ไม่นับรอบที่พักบัญชีไว้เพราะเครดิตหมด */
const MAX_ATTEMPTS = 20;
/** ดึงคำสั่งอ่านรูปใหม่จากหน้าโพยทุกเท่านี้ (คิวรูปอยู่ในบอท เว็บสั่งผ่านตารางได้อย่างเดียว) */
const REQUEST_POLL_MS = 5_000;

type Log = (...args: unknown[]) => void;

const queue: string[] = [];
/** รูปที่กำลังอ่านอยู่ — อ่านพร้อมกันหลายรูปแล้ว ต้องกันรูปเดียวกันถูกอ่านซ้อน */
const reading = new Set<string>();
const attempts = new Map<string, number>();
/** รูปที่รอลองใหม่ — ยังเป็น PENDING ในตาราง แต่ตั้งเวลาเข้าคิวไว้แล้ว */
const retrying = new Set<string>();
/** เวลาที่จะกลับไปลองแต่ละบัญชี (accountId → timestamp) */
const accountPausedUntil = new Map<string, number>();
/** รุ่นที่ใช้ไม่ได้เฉพาะรุ่นในบัญชีนั้น (`${accountId}:${model}` → timestamp) — รุ่นอื่นในบัญชีนี้และบัญชีอื่นยังใช้ได้ */
const accountModelPausedUntil = new Map<string, number>();
let accountsCache: { until: number; list: AiAccountClient[] } | null = null;
let log: Log = console.log;

/** ความผิดพลาดที่ลองใหม่ไปก็ไม่หาย (รูปเสีย/AI ปฏิเสธ/ไม่ได้ตั้ง key) — ต่างจากผู้ให้บริการล่มชั่วคราว */
class BadImageError extends Error {}
/** บัญชีที่ต้องใช้ถูกพักอยู่ทั้งหมด (เครดิตหมด/key ผิด) — รูปรอจนพักเสร็จ ไม่นับเป็นรอบที่ลองแล้ว */
class PausedError extends Error {}
/** ทุกบัญชีติด rate limit (429) พร้อมกัน — รอช่วงสั้น ๆ พร้อม jitter แล้วลองใหม่ ไม่นับเป็นรอบที่ลองแล้ว */
class RateLimitError extends Error {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const modelKey = (accountId: string, model: string) => `${accountId}:${model}`;
const accountPauseEnd = (accountId: string, model: string) =>
  Math.max(accountPausedUntil.get(accountId) ?? 0, accountModelPausedUntil.get(modelKey(accountId, model)) ?? 0);
const isAccountUsable = (account: AiAccountClient, model: string, now = Date.now()) =>
  now >= accountPauseEnd(account.id, model);

/** ชื่อตัวอ่านใน log — รุ่น + ชื่อบัญชีที่อ่านจริง และรุ่นแรกที่อ่านไม่ผ่าน (ถ้ามี) */
const readerOf = (read: AiRead) => {
  const format = (model: string, account?: string, free?: boolean) =>
    account ? `${model} · ${account}` : `${model}${free ? " บัญชีฟรี" : ""}`;
  const trained = read.trainedWith ? ` [+${read.trainedWith} ตัวอย่างฝึก]` : "";
  return read.escalated
    ? `AI (${format(read.escalated.model, read.escalated.account)} อ่านไม่ผ่าน: ${read.escalated.reason} → ${format(read.model, read.account)})${trained}`
    : `AI (${format(read.model, read.account, read.free)})${trained}`;
};

function toDbClient(row: {
  id: string;
  name: string;
  provider: "CLAUDE" | "OLLAMA";
  apiKey: string;
  host: string | null;
}): AiAccountClient {
  const fingerprint = `${row.name}\0${row.provider}\0${row.apiKey}\0${row.host ?? ""}`;
  const cached = dbClientCache.get(row.id);
  if (cached && cached.fingerprint === fingerprint) return cached.client;
  const provider = dbProviderToAi(row.provider);
  const client: AiAccountClient =
    provider === "claude"
      ? { id: row.id, name: row.name, provider, claude: new Anthropic({ apiKey: row.apiKey }) }
      : { id: row.id, name: row.name, provider, ollama: createOllamaClient(row.apiKey, row.host || process.env.OLLAMA_HOST || undefined) };
  dbClientCache.set(row.id, { fingerprint, client });
  return client;
}

/** โหลดบัญชี AI ที่เปิดใช้งานทั้งหมด (จากฐานข้อมูล + env สำรองสำหรับผู้ให้บริการที่ยังไม่ได้ตั้งในฐานข้อมูล) */
async function loadAccounts(): Promise<AiAccountClient[]> {
  const now = Date.now();
  if (accountsCache && now < accountsCache.until) return accountsCache.list;

  let rows: Array<{
    id: string;
    name: string;
    provider: "CLAUDE" | "OLLAMA";
    apiKey: string;
    host: string | null;
    pausedUntil: Date | null;
  }> = [];
  try {
    rows = await prisma.aiAccount.findMany({
      where: { enabled: true },
      orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, provider: true, apiKey: true, host: true, pausedUntil: true },
    });
  } catch (error) {
    // ฐานข้อมูลยังไม่ได้ migrate ตาราง ai_accounts → ใช้บัญชีจาก env ไปก่อน
    console.warn(`[OCR] โหลดบัญชี AI จากฐานข้อมูลไม่ได้ (${messageOf(error)}) — ใช้ค่าจาก env แทน`);
    accountsCache = { until: now + ACCOUNTS_TTL_MS, list: envAccounts };
    return envAccounts;
  }

  const dbAccounts: AiAccountClient[] = [];
  const providersInDb = new Set<AiProvider>();
  for (const row of rows) {
    const client = toDbClient(row);
    dbAccounts.push(client);
    providersInDb.add(client.provider);

    const dbUntil = row.pausedUntil ? row.pausedUntil.getTime() : null;
    const prevUntil = lastDbPaused.get(row.id);
    if (dbUntil === null && prevUntil) {
      // ผู้ดูแลกดรีเซ็ตสถานะจากหน้าเว็บแล้ว → ปลดพักในหน่วยความจำทันที
      accountPausedUntil.delete(row.id);
      pool.resetAccount(row.id);
      for (const key of accountModelPausedUntil.keys()) {
        if (key.startsWith(`${row.id}:`)) accountModelPausedUntil.delete(key);
      }
    } else if (dbUntil && dbUntil > (accountPausedUntil.get(row.id) ?? 0)) {
      accountPausedUntil.set(row.id, dbUntil);
    }
    lastDbPaused.set(row.id, dbUntil);
  }

  const combined = [...dbAccounts, ...envAccounts.filter((acc) => !providersInDb.has(acc.provider))];
  accountsCache = { until: now + ACCOUNTS_TTL_MS, list: combined };
  return combined;
}

/** บันทึกการพักบัญชีเมื่อเครดิตหมด / key ใช้ไม่ได้ / ติด 429 / ล่มชั่วคราว (และอัปเดตสถานะในฐานข้อมูลเมื่อเป็นปัญหาบัญชี) */
function pauseAccount(account: AiAccountClient, error: unknown, failure: Exclude<AiFailure, "image">) {
  const message = messageOf(error);
  if (failure === "rate_limit") {
    const decision = pool.recordRateLimit(account.id, retryAfterMsOf(error));
    const wasCooling = Date.now() < (accountPausedUntil.get(account.id) ?? 0);
    if (decision.until > (accountPausedUntil.get(account.id) ?? 0)) {
      accountPausedUntil.set(account.id, decision.until);
    }
    if (!wasCooling || decision.throttled) {
      const throttleNote = decision.throttled ? ` · ลดความเร็วพร้อมกันเหลือ ${decision.concurrency}/${pool.maxConcurrency}` : "";
      console.warn(
        `[OCR] ! บัญชี ${account.name} ติด rate limit (429) — พัก ${(decision.cooldownMs / 1000).toFixed(1)} วิ (ครั้งที่ ${decision.streak})${throttleNote}`,
      );
    }
    return;
  }

  const badModel = failure === "account" ? unusableModel(error) : null;
  if (badModel) {
    const key = modelKey(account.id, badModel);
    const wasPaused = Date.now() < (accountModelPausedUntil.get(key) ?? 0);
    accountModelPausedUntil.set(key, Date.now() + PAUSE_MS.account);
    if (!wasPaused) {
      console.warn(
        `[OCR] ! รุ่น ${badModel} ใช้ไม่ได้กับบัญชี ${account.name} (${message}) — พักรุ่นนี้ในบัญชีนี้ ${PAUSE_MS.account / 60_000} นาที (บัญชีอื่น/รุ่นอื่นยังใช้ได้)`,
      );
    }
    return;
  }

  const until = Date.now() + PAUSE_MS[failure];
  const wasPaused = Date.now() < (accountPausedUntil.get(account.id) ?? 0);
  accountPausedUntil.set(account.id, until);
  if (!wasPaused) {
    const why = failure === "account" ? "เครดิตหมดหรือ key ใช้ไม่ได้" : "ติดต่อไม่ได้ชั่วคราว";
    console.warn(`[OCR] ! บัญชี ${account.name} ${why} (${message}) — พัก ${PAUSE_MS[failure] / 60_000} นาที (สลับไปบัญชีอื่นที่มีเครดิตอัตโนมัติ)`);
  }

  if (failure === "account" && !account.id.startsWith("env:")) {
    lastDbPaused.set(account.id, until);
    void prisma.aiAccount
      .update({
        where: { id: account.id },
        data: { pausedUntil: new Date(until), lastError: message.slice(0, 500) },
      })
      .catch((dbErr) => console.error(`[OCR] บันทึกสถานะบัญชี ${account.name} ไม่สำเร็จ`, dbErr));
  }
}

/** กรองบัญชีที่ยังพร้อมใช้งานสำหรับรุ่นนี้ (ไม่ถูกพัก) */
function readyAccountsFor(accounts: readonly AiAccountClient[], model: string, now = Date.now()) {
  const provider = providerOf(model);
  return accounts.filter((account) => account.provider === provider && isAccountUsable(account, model, now));
}

/** ตัดรุ่นที่ไม่มีบัญชีพร้อมใช้ออก — รุ่นหลักหมดเครดิตทุกบัญชี = รุ่นอ่านซ้ำ (ถ้าอีกผู้ให้บริการยังใช้ได้) อ่านแทน · ไม่เหลือเลย = null */
function usableModels(models: OcrModels, accounts: readonly AiAccountClient[]): OcrModels | null {
  const now = Date.now();
  const mainReady = readyAccountsFor(accounts, models.model, now).length > 0;
  const hasStrong = Boolean(
    models.strongModel &&
      (models.strongModel !== models.model || (models.strongAccountId ?? null) !== (models.accountId ?? null)),
  );
  const strongReady = hasStrong && readyAccountsFor(accounts, models.strongModel, now).length > 0;

  if (mainReady) {
    return {
      model: models.model,
      strongModel: strongReady ? models.strongModel : "",
      accountId: models.accountId,
      strongAccountId: strongReady ? models.strongAccountId : null,
    };
  }
  if (strongReady) {
    return {
      model: models.strongModel,
      strongModel: "",
      accountId: models.strongAccountId,
      strongAccountId: null,
    };
  }
  return null;
}

/** อ่านรูปด้วย AI — strong = คนสั่งอ่านใหม่จากหน้าโพย (ใช้รุ่นอ่านซ้ำเลย) · models = รุ่นและบัญชีที่แม่หวยเลือก */
async function readWithAi(
  data: Uint8Array,
  mimeType: string,
  strong: boolean,
  models: OcrModels,
  onModel: (model: string) => Promise<void>,
  examples: readonly SlipFewShotExample[] = [],
): Promise<AiRead> {
  const allAccounts = await loadAccounts();
  if (allAccounts.length === 0) throw new BadImageError("ANTHROPIC_API_KEY / OLLAMA_API_KEY is not set");

  const neededProviders = new Set<AiProvider>([providerOf(models.model)]);
  if (models.strongModel) neededProviders.add(providerOf(models.strongModel));
  const hasAnyKeyForModels = allAccounts.some((account) => neededProviders.has(account.provider));
  if (!hasAnyKeyForModels) throw new BadImageError(`No active API key configured for ${models.model}`);

  const usable = usableModels(models, allAccounts);
  if (!usable) {
    // ถ้าบัญชีที่พักอยู่ทั้งหมดเป็นช่วงพักสั้น (≤ 60 วิ เช่น 429) → รอช่วงสั้น ๆ พร้อม jitter ไม่รอ 30 วิ
    const earliest = earliestPauseEnd(allAccounts, models);
    if (earliest > 0 && earliest - Date.now() <= 60_000) {
      throw new RateLimitError(`All AI accounts cooling down (${models.model})`);
    }
    throw new PausedError(`All AI accounts paused (${models.model})`);
  }

  const now = Date.now();
  // ส่งเฉพาะบัญชีที่ยังไม่ถูกพักสำหรับรุ่นหลักหรือรุ่นอ่านซ้ำ แล้วเรียงกระจายโหลด (least-in-flight + round-robin)
  const activeAccounts = pool.orderAccounts(
    allAccounts.filter(
      (account) =>
        (account.provider === providerOf(usable.model) && isAccountUsable(account, usable.model, now)) ||
        (usable.strongModel && account.provider === providerOf(usable.strongModel) && isAccountUsable(account, usable.strongModel, now)),
    ),
  );

  try {
    return await readSlipImage({ accounts: activeAccounts }, data, mimeType, {
      strong,
      onModel: (model) => onModel(model),
      onAccountStart: (account) => pool.begin(account.id),
      onAccountEnd: (account) => pool.end(account.id),
      onAccountSuccess: (account) => {
        const { rampedUp, concurrency } = pool.recordSuccess(account.id);
        if (rampedUp) log(`[OCR] เพิ่มความเร็วอ่านพร้อมกันกลับเป็น ${concurrency}/${pool.maxConcurrency} รูป`);
      },
      onAccountFailure: (account, error, failure) => pauseAccount(account, error, failure),
      models: usable,
      examples,
    });
  } catch (error) {
    const failure = aiFailure(error);
    if (failure === "image") throw new BadImageError(`AI: ${messageOf(error)}`);
    if (failure === "account") throw new PausedError(messageOf(error));
    if (failure === "rate_limit") throw new RateLimitError(messageOf(error));
    throw error;
  }
}

/** เวลาที่บัญชีแรกที่ใช้ได้กับรุ่นใดรุ่นหนึ่งจะพ้นพัก (0 = ไม่มีบัญชีที่เกี่ยวข้อง) */
function earliestPauseEnd(accounts: readonly AiAccountClient[], models: OcrModels): number {
  const candidates = [models.model, models.strongModel].filter(Boolean);
  const ends: number[] = [];
  for (const model of candidates) {
    const provider = providerOf(model);
    for (const account of accounts) {
      if (account.provider === provider) ends.push(accountPauseEnd(account.id, model));
    }
  }
  return ends.length === 0 ? 0 : Math.min(...ends);
}

/** รูปที่ติดพัก — รอจนบัญชีแรกที่ใช้ได้กับรุ่นใดรุ่นหนึ่งพักเสร็จ */
async function pauseDelay(models: OcrModels, short = false) {
  const accounts = await loadAccounts();
  const earliest = earliestPauseEnd(accounts, models);
  if (short) return pool.rateLimitRetryDelay(earliest || Date.now() + 2_000);
  if (earliest === 0) return RETRY_MS;
  return Math.max(RETRY_MS, earliest - Date.now());
}

/** หน้าโพยขึ้นว่ากำลังอ่านด้วยรุ่นไหน (ticket_images.ocrReader) — บันทึกไม่ได้ก็อ่านต่อ */
async function markReader(ticketId: string, reader: string) {
  try {
    await prisma.ticketImage.updateMany({ where: { ticketId, ocrStatus: "PENDING" }, data: { ocrReader: reader } });
  } catch (error) {
    console.error(`[OCR] บันทึกตัวอ่านของโพย ${ticketId} ไม่สำเร็จ`, error);
  }
}

/** ตั้งเวลาให้รูปกลับเข้าคิว — ระหว่างรอ ไม่ให้รอบดึงคำสั่งจากหน้าเว็บ (pollRequests) หยิบรูปนี้เข้าคิวก่อนเวลา */
function retryLater(ticketId: string, delayMs: number) {
  retrying.add(ticketId);
  setTimeout(() => {
    retrying.delete(ticketId);
    enqueueOcr(ticketId);
  }, delayMs);
}

async function ocrTicketImage(ticketId: string) {
  const image = await prisma.ticketImage.findUnique({
    where: { ticketId },
    select: {
      path: true,
      mimeType: true,
      ocrStatus: true,
      ocrEngine: true,
      ticket: {
        select: {
          customerId: true,
          senderId: true,
          groupId: true,
          draw: {
            select: {
              dealerId: true,
              dealer: {
                select: {
                  ocrModel: true,
                  ocrStrongModel: true,
                  ocrAccountId: true,
                  ocrStrongAccountId: true,
                },
              },
            },
          },
        },
      },
    },
  });
  if (!image || image.ocrStatus !== "PENDING") return;

  const models = resolveOcrModels(image.ticket.draw.dealer);
  try {
    const started = Date.now();
    const data = image.path ? await readTicketImage(image.path) : null;
    if (!data) throw new BadImageError(`image file missing: ${image.path ?? "(no path)"}`);
    const examples = await loadFewShotExamples(prisma, {
      dealerId: image.ticket.draw.dealerId,
      customerId: image.ticket.customerId,
      senderId: image.ticket.senderId,
      groupId: image.ticket.groupId,
      excludeTicketId: ticketId,
    });
    // คนสั่งอ่านใหม่จากหน้าโพย (ocrEngine ตั้งไว้) = รุ่นอ่านซ้ำเลย
    const read = await readWithAi(
      data,
      image.mimeType,
      image.ocrEngine !== null,
      models,
      (model) => markReader(ticketId, model),
      examples,
    );
    const result = await applyOcr(prisma, ticketId, { text: read.text, ocr: read });
    attempts.delete(ticketId);
    const lines = read.text ? read.text.split("\n").filter(Boolean).length : 0;
    log(
      `[OCR] ${readerOf(read)} อ่านรูปของโพย ${ticketId} แล้ว ${lines} บรรทัด (${((Date.now() - started) / 1000).toFixed(1)} วินาที) — ${result.action}`,
    );
  } catch (error) {
    if (error instanceof RateLimitError) return retryLater(ticketId, await pauseDelay(models, true));
    if (error instanceof PausedError) return retryLater(ticketId, await pauseDelay(models));

    const message = messageOf(error);
    const tried = (attempts.get(ticketId) ?? 0) + 1;
    if (error instanceof BadImageError || tried >= MAX_ATTEMPTS) {
      attempts.delete(ticketId);
      await applyOcr(prisma, ticketId, { error: message });
      console.warn(`[OCR] ! อ่านรูปของโพย ${ticketId} ไม่ได้ (${message}) — ต้องดูรูปแล้วพิมพ์เองในโพยรอตรวจ`);
      return;
    }

    attempts.set(ticketId, tried);
    console.warn(`[OCR] ติดต่อ AI (${models.model}) ไม่ได้ (${message}) — ลองใหม่ใน ${RETRY_MS / 1000} วินาที (ครั้งที่ ${tried})`);
    retryLater(ticketId, RETRY_MS);
  }
}

function drain() {
  while (reading.size < pool.concurrency && queue.length > 0) {
    const ticketId = queue.shift()!;
    reading.add(ticketId);
    // รูปเดียวพังต้องไม่ทำให้คิวหยุด
    void ocrTicketImage(ticketId)
      .catch((error) => console.error(`[OCR] อ่านรูปของโพย ${ticketId} ไม่สำเร็จ`, error))
      .finally(() => {
        reading.delete(ticketId);
        drain();
      });
  }
}

export function enqueueOcr(ticketId: string) {
  if (!queue.includes(ticketId) && !reading.has(ticketId)) queue.push(ticketId);
  drain();
}

/** ตอนบอทเริ่ม: รูปที่เก็บไว้แต่ยังไม่ได้อ่าน (บอทปิดไประหว่างรอคิว) กลับเข้าคิวตามลำดับเวลาที่ส่ง */
export async function resumeOcr(logger: Log) {
  log = logger;
  const [pending, accounts] = await Promise.all([
    prisma.ticketImage.findMany({
      where: { ocrStatus: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: { ticketId: true },
    }),
    loadAccounts(),
  ]);
  const providers = [...new Set(accounts.map((account) => account.provider))];
  if (providers.length > 0) {
    const names = providers.map((provider) => AI_PROVIDER_LABELS[provider]).join(" + ");
    log(`[OCR] อ่านรูปด้วย ${names} (${accounts.length} บัญชี · ค่าเริ่มต้น ${AUTO}) พร้อมกัน ${CONCURRENCY} รูป`);
  } else {
    console.warn("[OCR] ! ยังไม่มีบัญชี AI ที่เปิดใช้งาน และไม่ได้ตั้ง ANTHROPIC_API_KEY หรือ OLLAMA_API_KEY — อ่านรูปโพยไม่ได้");
  }
  if (pending.length > 0) log(`[OCR] มีรูปค้างอ่าน ${pending.length} รูป — อ่านต่อ`);
  for (const { ticketId } of pending) enqueueOcr(ticketId);
  setInterval(() => void pollRequests(), REQUEST_POLL_MS);
}

/**
 * คำสั่ง "อ่านรูปใหม่" จากหน้าโพย — เว็บเปลี่ยนรูปกลับเป็น PENDING ในตาราง (requestImageReread) แต่เข้าคิวในบอทไม่ได้
 * จึงดึงรูปที่ PENDING แต่ยังไม่อยู่ในคิว/กำลังอ่าน/รอลองใหม่ มาเข้าคิวเป็นระยะ ตามลำดับเวลาที่ส่ง
 */
async function pollRequests() {
  try {
    const pending = await prisma.ticketImage.findMany({
      where: { ocrStatus: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: { ticketId: true },
    });
    const fresh = pending.filter(
      ({ ticketId }) => !queue.includes(ticketId) && !reading.has(ticketId) && !retrying.has(ticketId),
    );
    if (fresh.length === 0) return;
    log(`[OCR] มีคำสั่งอ่านรูปใหม่ ${fresh.length} รูป — เข้าคิว`);
    for (const { ticketId } of fresh) enqueueOcr(ticketId);
  } catch (error) {
    console.error("[OCR] ดึงคำสั่งอ่านรูปใหม่ไม่สำเร็จ", error);
  }
}
