import { z } from "zod";

export const updateTrainingSampleSchema = z.object({
  id: z.string().min(1),
  groundTruth: z.string().trim().min(1, "aiTraining.validation.groundTruthRequired").max(20_000, "aiTraining.validation.groundTruthTooLong"),
  note: z.string().trim().max(500, "aiTraining.validation.noteTooLong").optional().default(""),
  useInPrompt: z.boolean(),
});

export const toggleTrainingSampleSchema = z.object({
  id: z.string().min(1),
  useInPrompt: z.boolean(),
});

export const deleteTrainingSampleSchema = z.object({
  id: z.string().min(1),
});

export const deleteTrainingSamplesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});

export type UpdateTrainingSampleInput = z.infer<typeof updateTrainingSampleSchema>;
