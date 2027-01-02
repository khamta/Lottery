/** รูปแบบข้อมูลตัวอย่างฝึก AI ที่ส่งจาก server ไป client (Date -> string) */
export type AiTrainingRow = {
  id: string;
  ticketId: string | null;
  senderName: string | null;
  aiModel: string | null;
  aiText: string;
  groundTruth: string;
  wasCorrected: boolean;
  accuracy: number;
  useInPrompt: boolean;
  note: string | null;
  updatedAt: string;
};

export type AiTrainingStats = {
  total: number;
  corrected: number;
  activeInPrompt: number;
  avgAccuracy: number;
};

/** คอลัมน์ที่ยอมให้เรียงได้ — ชื่อต้องตรงกับ field ใน Prisma */
export const AI_TRAINING_SORTABLE = ["updatedAt", "accuracy", "wasCorrected", "aiModel"] as const;
