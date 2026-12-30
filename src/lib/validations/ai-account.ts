import { z } from "zod";

export const aiProviderSchema = z.enum(["CLAUDE", "OLLAMA"]);

const optionalHostSchema = z
  .string()
  .trim()
  .max(200, "aiAccounts.validation.hostInvalid")
  .refine((value) => !value || /^https?:\/\/.+/.test(value), "aiAccounts.validation.hostInvalid");

const baseAiAccountSchema = z.object({
  name: z.string().trim().min(1, "aiAccounts.validation.nameRequired").max(120, "validation.nameMax"),
  provider: aiProviderSchema,
  host: optionalHostSchema,
  priority: z.coerce.number().int().min(0, "aiAccounts.validation.priorityRange").max(999, "aiAccounts.validation.priorityRange"),
  enabled: z.boolean(),
});

/** ฟอร์มเพิ่ม/แก้ไขใน dialog — apiKey ว่างได้ตอนแก้ไข (เก็บ key เดิม) · ตอนเพิ่มตรวจใน superRefine/createSchema */
export const aiAccountFormSchema = baseAiAccountSchema.extend({
  apiKey: z.string().trim().max(500, "aiAccounts.validation.apiKeyTooLong"),
});

export const createAiAccountSchema = baseAiAccountSchema.extend({
  apiKey: z
    .string()
    .trim()
    .min(1, "aiAccounts.validation.apiKeyRequired")
    .max(500, "aiAccounts.validation.apiKeyTooLong"),
});

export const updateAiAccountSchema = aiAccountFormSchema.extend({
  id: z.string().min(1, "validation.required"),
});

export const toggleAiAccountSchema = z.object({
  id: z.string().min(1, "validation.required"),
  enabled: z.boolean(),
});

export const resetAiAccountSchema = z.object({
  id: z.string().min(1, "validation.required"),
});

export const deleteAiAccountSchema = z.object({
  id: z.string().min(1, "validation.required"),
});

export type AiAccountFormInput = z.infer<typeof aiAccountFormSchema>;
export type CreateAiAccountInput = z.infer<typeof createAiAccountSchema>;
export type UpdateAiAccountInput = z.infer<typeof updateAiAccountSchema>;
