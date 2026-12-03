"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createAction } from "@/lib/action";
import { logAudit } from "@/lib/audit";
import { siteConfig } from "@/config/site";
import { isoToDate, zonedDateTime } from "@/lottery/date";
import { requireDealerId } from "@/lottery/dealer";
import { nextDrawStatus } from "@/lottery/draw-status";
import { removeTicketImage } from "@/lottery/image-store";
import {
  clearDrawDataSchema,
  createDrawSchema,
  deleteDrawSchema,
  setDrawStatusSchema,
  updateDrawSchema,
  type DrawInput,
  type DrawStatusValue,
} from "@/lib/validations/draw";

/**
 * งวดเป็นของแม่หวยที่เลือกอยู่ — เจ้าของแม่หวยแก้ได้ทุกอย่าง แต่แตะงวดของแม่หวยอื่นไม่ได้
 * สถานะคิดจากเลขที่ออก + ปุ่มปิด/เปิดรับในเมนูของแถว · ยังไม่ใช้อัตราจ่าย (รายงานคิดตามยอดแทงจริง)
 */

function toData(input: DrawInput, current: DrawStatusValue | null) {
  const topResult = input.topResult || null;
  const bottomResult = input.bottomResult || null;
  return {
    name: input.name,
    lottery: input.lottery,
    drawDate: isoToDate(input.drawDate),
    closesAt: input.closeTime ? zonedDateTime(input.drawDate, input.closeTime, siteConfig.timeZone) : null,
    status: nextDrawStatus({ topResult, bottomResult }, current),
    topResult,
    bottomResult,
    bottom3Result: input.bottom3Result || null,
  };
}

/** ชื่อซ้ำได้ข้ามประเภทหวย (ลาว/ไทย วันเดียวกัน) แต่ห้ามซ้ำในประเภทเดียวกัน — บอกให้ชัดแทน errors.conflict */
async function assertNameFree(tx: Prisma.TransactionClient, dealerId: string, input: DrawInput, exceptId?: string) {
  const clash = await tx.draw.findFirst({
    where: { dealerId, lottery: input.lottery, name: input.name, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new Error("draws.nameTaken");
}

/** งวดมีผลกับหน้าโพย รายงาน และ dashboard ด้วย */
function revalidateDraws() {
  for (const path of ["/draws", "/tickets", "/reports", "/dashboard"]) revalidatePath(path);
}

export const createDraw = createAction(
  createDrawSchema,
  async (input) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const draw = await prisma.$transaction(async (tx) => {
      await assertNameFree(tx, dealerId, input);
      const draw = await tx.draw.create({ data: { ...toData(input, null), dealerId } });

      await logAudit(tx, {
        action: "CREATE",
        entity: "Draw",
        entityId: draw.id,
        summary: draw.name,
        after: draw,
        user,
      });

      return draw;
    });

    revalidateDraws();
    return { id: draw.id };
  },
  { successMessage: "draws.created" },
);

export const updateDraw = createAction(
  updateDrawSchema,
  async ({ id, ...input }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const draw = await prisma.$transaction(async (tx) => {
      const before = await tx.draw.findFirst({ where: { id, dealerId } });
      if (!before) throw new Error("draws.notFound");
      await assertNameFree(tx, dealerId, input, id);

      const draw = await tx.draw.update({ where: { id }, data: toData(input, before.status) });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "Draw",
        entityId: draw.id,
        summary: draw.name,
        before,
        after: draw,
        user,
      });

      return draw;
    });

    revalidateDraws();
    return { id: draw.id };
  },
  { successMessage: "draws.updated" },
);

/** ปิดรับ / เปิดรับอีกครั้ง — งวดที่ออกผลแล้วต้องลบเลขที่ออกก่อน */
export const setDrawStatus = createAction(
  setDrawStatusSchema,
  async ({ id, status }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const draw = await prisma.$transaction(async (tx) => {
      const before = await tx.draw.findFirst({ where: { id, dealerId } });
      if (!before) throw new Error("draws.notFound");
      if (before.status === "SETTLED") throw new Error("draws.alreadySettled");
      // เลยเวลาออกผลแล้ว เปิดรับไปก็ถูกปิดเองทันที — ต้องแก้เวลาออกผลก่อน
      if (status === "OPEN" && before.closesAt && before.closesAt <= new Date()) throw new Error("draws.closeTimePassed");

      const draw = await tx.draw.update({ where: { id }, data: { status } });

      await logAudit(tx, {
        action: "UPDATE",
        entity: "Draw",
        entityId: draw.id,
        summary: draw.name,
        before,
        after: draw,
        user,
      });

      return draw;
    });

    revalidateDraws();
    return { id: draw.id };
  },
  { successMessage: "draws.statusChanged" },
);

/** ลบไฟล์รูปโพยบนดิสก์ทีละชุดเพื่อไม่ให้เปิดไฟล์พร้อมกันมากเกินไป */
async function removeImagesInBatches(imagePaths: string[]) {
  for (let i = 0; i < imagePaths.length; i += 50) {
    await Promise.all(imagePaths.slice(i, i + 50).map((path) => removeTicketImage(path).catch(() => undefined)));
  }
}

export const deleteDraw = createAction(
  deleteDrawSchema,
  async ({ id }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const { imagePaths } = await prisma.$transaction(async (tx) => {
      const draw = await tx.draw.findFirst({ where: { id, dealerId }, select: { id: true } });
      if (!draw) throw new Error("draws.notFound");

      const images = await tx.ticketImage.findMany({
        where: { ticket: { drawId: id } },
        select: { path: true, originalPath: true },
      });
      const imagePaths = [
        ...new Set(images.flatMap((img) => [img.path, img.originalPath].filter((p): p is string => Boolean(p)))),
      ];

      // ลบรายการแทงและโพยทั้งหมดในงวดออกจาก DB (ticket_images และ ticket_reads ถูกลบตาม cascade ของ Ticket)
      const { count: bets } = await tx.bet.deleteMany({ where: { drawId: id } });
      const { count: tickets } = await tx.ticket.deleteMany({ where: { drawId: id } });
      const before = await tx.draw.delete({ where: { id } });

      await logAudit(tx, {
        action: "DELETE",
        entity: "Draw",
        entityId: before.id,
        summary: before.name,
        before: { ...before, tickets, bets, images: images.length },
        user,
      });

      return { imagePaths };
    });

    await removeImagesInBatches(imagePaths);

    revalidateDraws();
    revalidatePath("/customers");
    return { id };
  },
  { successMessage: "draws.deleted" },
);

/**
 * ลบข้อมูลทั้งหมดภายในงวด (โพย รายการแทง รูปโพย และสถานะการอ่าน) ออกจากฐานข้อมูลและไฟล์รูปบนดิสก์จริง
 * คงตัวงวดไว้ (ยอดโพยเป็น 0) — ใช้ได้กับทุกสถานะงวดเพื่อคืนพื้นที่ฐานข้อมูลและดิสก์
 */
export const clearDrawData = createAction(
  clearDrawDataSchema,
  async ({ id }) => {
    const user = await requireUser();
    const dealerId = await requireDealerId(user.id);

    const { deleted, imagePaths } = await prisma.$transaction(async (tx) => {
      const draw = await tx.draw.findFirst({ where: { id, dealerId }, select: { id: true, name: true } });
      if (!draw) throw new Error("draws.notFound");

      const images = await tx.ticketImage.findMany({
        where: { ticket: { drawId: id } },
        select: { path: true, originalPath: true },
      });
      const imagePaths = [
        ...new Set(images.flatMap((img) => [img.path, img.originalPath].filter((p): p is string => Boolean(p)))),
      ];

      // ลบรายการแทงและโพยทั้งหมดในงวด (ticket_images และ ticket_reads ถูกลบตาม cascade ของ Ticket)
      const { count: bets } = await tx.bet.deleteMany({ where: { drawId: id } });
      const { count: tickets } = await tx.ticket.deleteMany({ where: { drawId: id } });

      if (tickets === 0 && bets === 0) throw new Error("draws.noDataToClear");

      await logAudit(tx, {
        action: "DELETE",
        entity: "Draw",
        entityId: draw.id,
        summary: draw.name,
        before: { tickets, bets, images: images.length },
        user,
      });

      return { deleted: { tickets, bets, images: images.length }, imagePaths };
    });

    await removeImagesInBatches(imagePaths);

    revalidateDraws();
    revalidatePath("/customers");
    return { id, ...deleted };
  },
  { successMessage: "draws.dataCleared" },
);
