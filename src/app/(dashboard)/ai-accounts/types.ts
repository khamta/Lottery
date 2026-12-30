import type { DbAiProvider } from "@/lottery/ai-models";

/** รูปแบบข้อมูลบัญชี AI ที่ส่งจาก server ไป client (ปิดบัง apiKey เสมอ · Date -> string) */
export type AiAccountRow = {
  id: string;
  name: string;
  provider: DbAiProvider;
  maskedKey: string;
  host: string | null;
  priority: number;
  enabled: boolean;
  pausedUntil: string | null;
  lastError: string | null;
  dealerCount: number;
  updatedAt: string;
};

/** คอลัมน์ที่ยอมให้เรียงได้ — ชื่อต้องตรงกับ field ใน Prisma */
export const AI_ACCOUNT_SORTABLE = ["priority", "name", "provider", "updatedAt"] as const;
