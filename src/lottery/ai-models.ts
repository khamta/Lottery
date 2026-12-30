/**
 * รุ่น AI และบัญชี API key ที่ใช้อ่านรูปโพย — แยกจาก image-ai.ts (ไม่ import SDK) เพื่อให้ฟอร์มฝั่ง client ใช้รายการเดียวกันได้
 *
 * มีสองผู้ให้บริการ: Claude (ANTHROPIC_API_KEY) และ Ollama Cloud (OLLAMA_API_KEY) — ผสมกันได้ เช่น Ollama อ่านก่อน Claude อ่านซ้ำ
 *   Claude  เลือกได้เฉพาะรุ่นในรายการ OCR_MODELS
 *   Ollama  เลือกได้ทุกรุ่นบน Ollama Cloud ที่อ่านรูปได้ — หน้าแม่หวยดึงรายการสด (listOllamaVisionModels ใน ollama.ts)
 *           รุ่น Ollama ใน OCR_MODELS เป็นแค่ชื่อที่แสดงสวย ๆ และรายการสำรองเมื่อดึงไม่ได้
 *
 * แม่หวยแต่ละรายเลือกเองที่หน้าแม่หวย — มีผลกับรูปถัดไป ไม่ต้องแก้ env หรือรีสตาร์ตบอท
 *   รุ่นหลัก (dealers.ocrModel)             null = อัตโนมัติ: รุ่นหลักและรุ่นอ่านซ้ำตาม env (OCR_MODEL → OCR_STRONG_MODEL)
 *                                          ชื่อรุ่น = รุ่นนั้นอ่านทุกรูปก่อน
 *   บัญชีหลัก (dealers.ocrAccountId)       null = อัตโนมัติ (ใช้บัญชีแรกของผู้ให้บริการนั้นตามลำดับ priority · หมดเงินสลับอัตโนมัติ)
 *   รุ่นอ่านซ้ำ (dealers.ocrStrongModel)     ใช้เมื่อเลือกรุ่นหลักเอง — รุ่นหลักอ่านไม่ผ่านจึงให้รุ่นนี้อ่านซ้ำ
 *                                          (รวมถึงตอนสั่งอ่านใหม่จากหน้าโพย) · null = ไม่อ่านซ้ำ ใช้รุ่นหลักรุ่นเดียว
 *   บัญชีอ่านซ้ำ (dealers.ocrStrongAccountId) null = อัตโนมัติ · ระบุคนละบัญชีกับบัญชีหลักได้ (แม้เป็นรุ่นเดียวกัน)
 */

export type AiProvider = "claude" | "ollama";
export type DbAiProvider = "CLAUDE" | "OLLAMA";

/** รุ่นที่รู้จัก — ชื่อรุ่นเป็นชื่อเฉพาะ ไม่ต้องแปล · Ollama ใช้ชื่อตาม https://ollama.com/api/tags (เฉพาะรุ่นที่อ่านรูปได้) */
export const OCR_MODELS = [
  { id: "claude-haiku-4-5-20251001", label: "Claude Haiku 4.5", provider: "claude" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", provider: "claude" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", provider: "claude" },
  { id: "claude-fable-5-1", label: "Claude Fable 5.1", provider: "claude" },
  { id: "gemma4:31b", label: "Gemma 4 31B", provider: "ollama" },
  { id: "glm-5.3-flash", label: "GLM 5.3 Flash", provider: "ollama" },
  { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", provider: "ollama" },
  { id: "mistral-large-4", label: "Mistral Large 4", provider: "ollama" },
  { id: "kimi-k3", label: "Kimi K3", provider: "ollama" },
] as const satisfies ReadonlyArray<{ id: string; label: string; provider: AiProvider }>;

export const AI_PROVIDERS = ["claude", "ollama"] as const satisfies readonly AiProvider[];
/** ชื่อผู้ให้บริการ (หัวกลุ่มในตัวเลือก) — ชื่อเฉพาะ ไม่ต้องแปล */
export const AI_PROVIDER_LABELS: Record<AiProvider, string> = { claude: "Claude (Anthropic)", ollama: "Ollama Cloud" };

export const dbProviderToAi = (provider: DbAiProvider): AiProvider => (provider === "CLAUDE" ? "claude" : "ollama");
export const aiProviderToDb = (provider: AiProvider): DbAiProvider => (provider === "claude" ? "CLAUDE" : "OLLAMA");

/** ปิดบัง API key สำหรับแสดงบนหน้าเว็บและบันทึกใน audit log — ไม่ส่ง key จริงกลับฝั่ง client */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••";
  if (trimmed.length <= 14) return `••••${trimmed.slice(-4)}`;
  return `${trimmed.slice(0, 7)}…${trimmed.slice(-4)}`;
}

/** ข้อมูลบัญชี AI ที่ส่งให้ฟอร์มเลือกแม่หวย (ไม่มี apiKey) */
export type AiAccountOption = {
  id: string;
  name: string;
  provider: AiProvider;
  enabled: boolean;
  pausedUntil: string | null;
};

/** รุ่น Ollama ที่รู้จัก — รายการสำรองเมื่อดึงรายการสดจาก Ollama Cloud ไม่ได้ */
export const OLLAMA_FALLBACK_MODELS: string[] = OCR_MODELS.filter((model) => model.provider === "ollama").map((model) => model.id);

/** ค่าในฟอร์ม: อัตโนมัติ (เก็บเป็น null ในตาราง) */
export const OCR_MODEL_AUTO = "auto";
/** "auto" หรือชื่อรุ่น */
export type OcrModelField = string;
/** ค่าในฟอร์มของรุ่นอ่านซ้ำ: ไม่อ่านซ้ำ (เก็บเป็น null ในตาราง) */
export const OCR_REREAD_NONE = "none";
/** "none" หรือชื่อรุ่น */
export type OcrStrongModelField = string;
/** ค่าในฟอร์มของบัญชี AI: อัตโนมัติตามลำดับ priority (เก็บเป็น null ในตาราง) */
export const OCR_ACCOUNT_AUTO = "auto";
/** "auto" หรือรหัสบัญชี AI (ai_accounts.id) */
export type OcrAccountField = string;

/** ชื่อรุ่นของ Ollama: name หรือ name:tag (ตัวอักษร ตัวเลข . _ -) */
const OLLAMA_NAME = /^[a-z0-9][a-z0-9._-]*(:[a-z0-9._-]+)?$/i;

export const ocrModelLabel = (id: string) => OCR_MODELS.find((model) => model.id === id)?.label ?? id;

/** เลือกรุ่นนี้ได้ไหม — Claude ต้องอยู่ในรายการ · Ollama รับทุกชื่อที่ถูกรูปแบบ (รายการบน Ollama Cloud เปลี่ยนได้ตลอด) */
export function isSelectableModel(value: string): boolean {
  if (value.startsWith("claude-")) return OCR_MODELS.some((model) => model.id === value);
  return value.length <= 100 && OLLAMA_NAME.test(value);
}

/** รุ่นนี้เรียกผ่านผู้ให้บริการไหน — รุ่นนอกรายการ (ตั้งใน env) ดูจากชื่อ: claude-* = Claude นอกนั้น Ollama */
export function providerOf(model: string): AiProvider {
  return OCR_MODELS.find((item) => item.id === model)?.provider ?? (model.startsWith("claude-") ? "claude" : "ollama");
}

/** รุ่นที่อ่านทุกรูปก่อนในโหมดอัตโนมัติ (CLAUDE_OCR_MODEL = ชื่อเดิม ยังใช้ได้) */
export const AI_MODEL = process.env.OCR_MODEL || process.env.CLAUDE_OCR_MODEL || "claude-sonnet-5-5";
/** รุ่นที่อ่านซ้ำเมื่อรุ่นแรกอ่านไม่ผ่านในโหมดอัตโนมัติ — ค่าว่าง (หรือรุ่นเดียวกับ AI_MODEL) = ไม่อ่านซ้ำ */
export const AI_STRONG_MODEL = process.env.OCR_STRONG_MODEL ?? process.env.CLAUDE_OCR_STRONG_MODEL ?? "claude-opus-5-5";

/** ค่าในตาราง → ค่าในฟอร์ม (null / รุ่นที่เลิกให้เลือกแล้ว = อัตโนมัติ) */
export const ocrModelField = (value: string | null): OcrModelField =>
  value && isSelectableModel(value) ? value : OCR_MODEL_AUTO;

/** ค่าในฟอร์ม → ค่าในตาราง */
export const ocrModelColumn = (value: OcrModelField) => (value === OCR_MODEL_AUTO ? null : value);

/** รุ่นอ่านซ้ำ: ค่าในตาราง → ค่าในฟอร์ม (null / รุ่นที่เลิกให้เลือกแล้ว = ไม่อ่านซ้ำ) */
export const ocrStrongModelField = (value: string | null): OcrStrongModelField =>
  value && isSelectableModel(value) ? value : OCR_REREAD_NONE;

/** บัญชี AI: ค่าในตาราง → ค่าในฟอร์ม */
export const ocrAccountField = (value: string | null | undefined): OcrAccountField => value || OCR_ACCOUNT_AUTO;

/** บัญชีหลัก: ค่าในฟอร์ม → ค่าในตาราง (โหมดอัตโนมัติหรือเลือกบัญชีอัตโนมัติ = null) */
export const ocrAccountColumn = (value: OcrAccountField | undefined, model: OcrModelField) =>
  !value || value === OCR_ACCOUNT_AUTO || model === OCR_MODEL_AUTO ? null : value;

/** รุ่นอ่านซ้ำ: ค่าในฟอร์ม → ค่าในตาราง (อัตโนมัติ = null · รุ่นเดียวกันแต่คนละบัญชี = เก็บไว้ให้อ่านซ้ำได้) */
export const ocrStrongModelColumn = (
  value: OcrStrongModelField,
  model: OcrModelField,
  strongAccountId?: OcrAccountField,
  accountId?: OcrAccountField,
) => {
  if (value === OCR_REREAD_NONE || model === OCR_MODEL_AUTO) return null;
  if (value === model && (strongAccountId ?? OCR_ACCOUNT_AUTO) === (accountId ?? OCR_ACCOUNT_AUTO)) return null;
  return value;
};

/** บัญชีอ่านซ้ำ: ค่าในฟอร์ม → ค่าในตาราง */
export const ocrStrongAccountColumn = (
  value: OcrAccountField | undefined,
  strongModel: OcrStrongModelField,
  model: OcrModelField,
  accountId?: OcrAccountField,
) => {
  if (!value || value === OCR_ACCOUNT_AUTO) return null;
  if (!ocrStrongModelColumn(strongModel, model, value, accountId)) return null;
  return value;
};

export type OcrModels = {
  model: string;
  strongModel: string;
  /** บัญชี AI ที่ระบุสำหรับรุ่นหลัก (null/undefined = อัตโนมัติตามลำดับ priority) */
  accountId?: string | null;
  /** บัญชี AI ที่ระบุสำหรับรุ่นอ่านซ้ำ (null/undefined = อัตโนมัติตามลำดับ priority) */
  strongAccountId?: string | null;
};

/** รุ่นและบัญชีที่แม่หวยเลือก → ค่าที่ใช้อ่านจริง — อ่านผ่านค่าในฟอร์มเพื่อให้ตรงกับที่หน้าแม่หวยแสดง */
export function resolveOcrModels(
  dealer?: {
    ocrModel: string | null;
    ocrStrongModel?: string | null;
    ocrAccountId?: string | null;
    ocrStrongAccountId?: string | null;
  } | null,
): OcrModels {
  const model = ocrModelField(dealer?.ocrModel ?? null);
  if (model === OCR_MODEL_AUTO) return { model: AI_MODEL, strongModel: AI_STRONG_MODEL };
  const accountId = dealer?.ocrAccountId ?? null;
  const strongModel = ocrStrongModelField(dealer?.ocrStrongModel ?? null);
  const strongAccountId = dealer?.ocrStrongAccountId ?? null;
  const redundant = strongModel === OCR_REREAD_NONE || (strongModel === model && strongAccountId === accountId);
  return {
    model,
    strongModel: redundant ? "" : strongModel,
    ...(accountId ? { accountId } : {}),
    ...(!redundant && strongAccountId ? { strongAccountId } : {}),
  };
}
