"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { createAction } from "@/lib/action";
import { logAudit } from "@/lib/audit";
import { requireAdminAccess } from "@/lottery/access";
import { maskApiKey } from "@/lottery/ai-models";
import {
  createAiAccountSchema,
  deleteAiAccountSchema,
  resetAiAccountSchema,
  toggleAiAccountSchema,
  updateAiAccountSchema,
} from "@/lib/validations/ai-account";

/**
 * บัญชี AI / API key สำหรับอ่านรูปโพย — จัดการได้เฉพาะผู้ดูแลระบบ
 * ห้ามส่ง apiKey ดิบเข้า audit log (ใช้ maskedKey แทนเสมอ)
 */

const auditView = (account: {
  name: string;
  provider: string;
  apiKey: string;
  host: string | null;
  priority: number;
  enabled: boolean;
  pausedUntil: Date | null;
}) => ({
  name: account.name,
  provider: account.provider,
  apiKey: maskApiKey(account.apiKey),
  host: account.host,
  priority: account.priority,
  enabled: account.enabled,
  paused: account.pausedUntil ? account.pausedUntil.toISOString() : null,
});

function revalidateAiAccounts() {
  revalidatePath("/ai-accounts");
  revalidatePath("/dealers");
}

export const createAiAccount = createAction(
  createAiAccountSchema,
  async (input) => {
    const user = await requireRole(["ADMIN"]);
    await requireAdminAccess(user.id);

    const account = await prisma.$transaction(async (tx) => {
      const account = await tx.aiAccount.create({
        data: {
          name: input.name,
          provider: input.provider,
          apiKey: input.apiKey,
          host: input.provider === "OLLAMA" && input.host ? input.host : null,
          priority: input.priority,
          enabled: input.enabled,
        },
      });

      await logAudit(tx, {
        action: "CREATE",
        entity: "AiAccount",
        entityId: account.id,
        summary: account.name,
        after: auditView(account),
        user,
      });

      return account;
    });

    revalidateAiAccounts();
    return { id: account.id };
  },
  { successMessage: "aiAccounts.created" },
);

export const updateAiAccount = createAction(
  updateAiAccountSchema,
  async ({ id, ...input }) => {
    const user = await requireRole(["ADMIN"]);
    await requireAdminAccess(user.id);

    const account = await prisma.$transaction(async (tx) => {
      const before = await tx.aiAccount.findUnique({ where: { id } });
      if (!before) throw new Error("aiAccounts.notFound");

      const nextApiKey = input.apiKey || before.apiKey;
      const keyChanged = nextApiKey !== before.apiKey;
      const providerChanged = input.provider !== before.provider;

      // เปลี่ยนผู้ให้บริการของบัญชี → ล้างการผูกจากแม่หวยที่ใช้บัญชีนี้ (กันแม่หวยเลือกรุ่นไม่ตรงผู้ให้บริการ)
      if (providerChanged) {
        await tx.dealer.updateMany({ where: { ocrAccountId: id }, data: { ocrAccountId: null } });
        await tx.dealer.updateMany({ where: { ocrStrongAccountId: id }, data: { ocrStrongAccountId: null } });
      }

      const account = await tx.aiAccount.update({
        where: { id },
        data: {
          name: input.name,
          provider: input.provider,
          apiKey: nextApiKey,
          host: input.provider === "OLLAMA" && input.host ? input.host : null,
          priority: input.priority,
          enabled: input.enabled,
          // เปลี่ยน key ใหม่ → ล้างสถานะพัก/เครดิตหมดให้ลองใช้ทันที
          ...(keyChanged || providerChanged ? { pausedUntil: null, lastError: null } : {}),
        },
      });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "AiAccount",
        entityId: account.id,
        summary: account.name,
        before: auditView(before),
        after: auditView(account),
        user,
      });

      return account;
    });

    revalidateAiAccounts();
    return { id: account.id };
  },
  { successMessage: "aiAccounts.updated" },
);

export const toggleAiAccount = createAction(
  toggleAiAccountSchema,
  async ({ id, enabled }) => {
    const user = await requireRole(["ADMIN"]);
    await requireAdminAccess(user.id);

    const account = await prisma.$transaction(async (tx) => {
      const before = await tx.aiAccount.findUnique({ where: { id } });
      if (!before) throw new Error("aiAccounts.notFound");

      const account = await tx.aiAccount.update({ where: { id }, data: { enabled } });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "AiAccount",
        entityId: account.id,
        summary: account.name,
        before: { enabled: before.enabled },
        after: { enabled: account.enabled },
        user,
      });

      return account;
    });

    revalidateAiAccounts();
    return { id: account.id, enabled: account.enabled };
  },
  { successMessage: "aiAccounts.toggled" },
);

/** ล้างสถานะพัก/เครดิตหมดหลังเติมเงินแล้ว — บอทจะกลับมาใช้บัญชีนี้ทันทีในรอบถัดไป */
export const resetAiAccountStatus = createAction(
  resetAiAccountSchema,
  async ({ id }) => {
    const user = await requireRole(["ADMIN"]);
    await requireAdminAccess(user.id);

    const account = await prisma.$transaction(async (tx) => {
      const before = await tx.aiAccount.findUnique({ where: { id } });
      if (!before) throw new Error("aiAccounts.notFound");

      const account = await tx.aiAccount.update({
        where: { id },
        data: { pausedUntil: null, lastError: null },
      });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "AiAccount",
        entityId: account.id,
        summary: account.name,
        before: { pausedUntil: before.pausedUntil, lastError: before.lastError },
        after: { pausedUntil: null, lastError: null },
        user,
      });

      return account;
    });

    revalidateAiAccounts();
    return { id: account.id };
  },
  { successMessage: "aiAccounts.resetDone" },
);

export const deleteAiAccount = createAction(
  deleteAiAccountSchema,
  async ({ id }) => {
    const user = await requireRole(["ADMIN"]);
    await requireAdminAccess(user.id);

    await prisma.$transaction(async (tx) => {
      const before = await tx.aiAccount.findUnique({ where: { id } });
      if (!before) throw new Error("aiAccounts.notFound");

      await tx.aiAccount.delete({ where: { id } });

      await logAudit(tx, {
        action: "DELETE",
        entity: "AiAccount",
        entityId: before.id,
        summary: before.name,
        before: auditView(before),
        user,
      });
    });

    revalidateAiAccounts();
    return { id };
  },
  { successMessage: "aiAccounts.deleted" },
);
