"use server";

import { z } from "zod";

import { createAction } from "@/lib/action";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireDealerId } from "@/lottery/dealer";
import type { DrawOverLimitAlert } from "@/lottery/over-limit-alert";
import { getLimitRules } from "@/lottery/queries";
import { findOverLimits, type StakeGroup } from "@/lottery/report";

/** จำนวนงวดเปิดรับสูงสุดที่ตรวจพร้อมกัน */
const OPEN_DRAWS_MAX = 20;

const checkSchema = z.object({});

/**
 * ตรวจเลขเกินเพดานอั้นของทุกงวดที่เปิดรับอยู่ของแม่หวยที่เลือก — ใช้โดย <OverLimitAlert /> เพื่อเด้งป๊อปอัพเตือนในระบบ
 * อ่านอย่างเดียว (ไม่เขียนข้อมูล) · รวมยอดทุกงวดเปิดรับในคำสั่ง groupBy เดียว
 */
export const checkOverLimits = createAction(checkSchema, async () => {
  const user = await requireUser();
  const dealerId = await requireDealerId(user.id);

  const [draws, limits] = await Promise.all([
    prisma.draw.findMany({
      where: { dealerId, status: "OPEN" },
      orderBy: [{ drawDate: "desc" }, { createdAt: "desc" }],
      take: OPEN_DRAWS_MAX,
      select: { id: true, name: true },
    }),
    getLimitRules(dealerId),
  ]);

  if (draws.length === 0 || limits.length === 0) {
    return { dealerId, draws: [] as DrawOverLimitAlert[] };
  }

  const grouped = await prisma.bet.groupBy({
    by: ["drawId", "number", "digits", "position", "currency"],
    where: { drawId: { in: draws.map((draw) => draw.id) } },
    _sum: { amount: true },
  });

  const stakesByDraw = new Map<string, StakeGroup[]>();
  for (const row of grouped) {
    const list = stakesByDraw.get(row.drawId) ?? [];
    list.push({
      number: row.number,
      digits: row.digits,
      position: row.position,
      currency: row.currency,
      amount: Number(row._sum.amount ?? 0),
    });
    stakesByDraw.set(row.drawId, list);
  }

  const alerts: DrawOverLimitAlert[] = [];
  for (const draw of draws) {
    const items = findOverLimits(stakesByDraw.get(draw.id) ?? [], limits);
    if (items.length > 0) alerts.push({ drawId: draw.id, drawName: draw.name, items });
  }

  return { dealerId, draws: alerts };
});
