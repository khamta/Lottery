"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createAction } from "@/lib/action";
import { logAudit, logAuditMany } from "@/lib/audit";
import { requireDealerId } from "@/lottery/dealer";
import { computeSlipAccuracy } from "@/lottery/ai-training";
import {
  deleteTrainingSampleSchema,
  deleteTrainingSamplesSchema,
  toggleTrainingSampleSchema,
  updateTrainingSampleSchema,
} from "@/lib/validations/ai-training";

const summaryOf = (sample: { senderName: string | null; groundTruth: string }) =>
  sample.senderName ? `${sample.senderName} · ${sample.groundTruth.split("\n")[0]?.slice(0, 40) ?? ""}` : sample.groundTruth.split("\n")[0]?.slice(0, 60) ?? "";

export const updateTrainingSample = createAction(
  updateTrainingSampleSchema,
  async ({ id, groundTruth, note, useInPrompt }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const updated = await prisma.$transaction(async (tx) => {
      const before = await tx.aiTrainingSample.findFirst({ where: { id, dealerId } });
      if (!before) throw new Error("aiTraining.notFound");

      const { wasCorrected, accuracy } = computeSlipAccuracy(before.aiText, groundTruth);
      const sample = await tx.aiTrainingSample.update({
        where: { id },
        data: {
          groundTruth,
          note: note || null,
          useInPrompt,
          wasCorrected,
          accuracy,
        },
      });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "AiTrainingSample",
        entityId: sample.id,
        summary: summaryOf(sample),
        before: {
          groundTruth: before.groundTruth,
          note: before.note,
          useInPrompt: before.useInPrompt,
          accuracy: before.accuracy,
        },
        after: {
          groundTruth: sample.groundTruth,
          note: sample.note,
          useInPrompt: sample.useInPrompt,
          accuracy: sample.accuracy,
        },
        user,
      });

      return sample;
    });

    revalidatePath("/ai-training");
    return { id: updated.id, wasCorrected: updated.wasCorrected, accuracy: updated.accuracy };
  },
  { successMessage: "aiTraining.updated" },
);

export const toggleTrainingSample = createAction(
  toggleTrainingSampleSchema,
  async ({ id, useInPrompt }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const updated = await prisma.$transaction(async (tx) => {
      const before = await tx.aiTrainingSample.findFirst({ where: { id, dealerId } });
      if (!before) throw new Error("aiTraining.notFound");

      const sample = await tx.aiTrainingSample.update({
        where: { id },
        data: { useInPrompt },
      });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "AiTrainingSample",
        entityId: sample.id,
        summary: summaryOf(sample),
        before: { useInPrompt: before.useInPrompt },
        after: { useInPrompt: sample.useInPrompt },
        user,
      });

      return sample;
    });

    revalidatePath("/ai-training");
    return { id: updated.id, useInPrompt: updated.useInPrompt };
  },
  { successMessage: "aiTraining.toggled" },
);

export const deleteTrainingSample = createAction(
  deleteTrainingSampleSchema,
  async ({ id }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    await prisma.$transaction(async (tx) => {
      const before = await tx.aiTrainingSample.findFirst({ where: { id, dealerId } });
      if (!before) throw new Error("aiTraining.notFound");

      await tx.aiTrainingSample.delete({ where: { id } });

      await logAudit(tx, {
        action: "DELETE",
        entity: "AiTrainingSample",
        entityId: before.id,
        summary: summaryOf(before),
        before: {
          senderName: before.senderName,
          aiModel: before.aiModel,
          accuracy: before.accuracy,
          wasCorrected: before.wasCorrected,
        },
        user,
      });
    });

    revalidatePath("/ai-training");
    return { id };
  },
  { successMessage: "aiTraining.deleted" },
);

export const deleteTrainingSamples = createAction(
  deleteTrainingSamplesSchema,
  async ({ ids }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const count = await prisma.$transaction(async (tx) => {
      const samples = await tx.aiTrainingSample.findMany({
        where: { id: { in: ids }, dealerId },
      });
      if (samples.length === 0) return 0;

      await tx.aiTrainingSample.deleteMany({
        where: { id: { in: samples.map((s) => s.id) } },
      });

      await logAuditMany(
        tx,
        samples.map((before) => ({
          action: "DELETE" as const,
          entity: "AiTrainingSample",
          entityId: before.id,
          summary: summaryOf(before),
          before: {
            senderName: before.senderName,
            aiModel: before.aiModel,
            accuracy: before.accuracy,
            wasCorrected: before.wasCorrected,
          },
          user,
        })),
      );

      return samples.length;
    });

    revalidatePath("/ai-training");
    return { count };
  },
  { successMessage: "aiTraining.deletedMany" },
);
