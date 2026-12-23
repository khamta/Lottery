import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { closeExpiredDraws } from "@/lottery/draw-close";
import { buildOrderBy, buildQueryString, paginate, parseListParams, toRoute } from "@/lib/query";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { getTranslations } from "@/i18n/server";
import { getDealerContext } from "@/lottery/dealer";
import { GROUP_READ_SELECT, type GroupReadSettings } from "@/lottery/group-read";
import { rulesOf } from "@/lottery/ingest";
import { oddLakTicketIds } from "@/lottery/odd-lak";
import { DealerSwitcher } from "@/lottery/components/dealer-switcher";
import { dealerUnreadCounts } from "@/lottery/unread";
import { NoDealer } from "@/lottery/components/no-dealer";
import type { PageProps } from "@/types";
import { TicketsView } from "./_components/tickets-view";
import { editedWhere, readTicketFilters, REREAD_DRAW_MAX, rereadableWhere, ticketWhere, withImageWhere } from "./filters";
import {
  groupKeyOf,
  groupWhere,
  groupParamValue,
  isUnread,
  loadTicketGroups,
  readGroupParam,
  readRememberedParams,
  resolveGroups,
} from "./groups";
import { TICKET_SORTABLE, ticketFiltersCookie, type TicketRow } from "./types";

export const metadata: Metadata = { title: "Tickets" };

/** จำนวนตัวเลือกในฟอร์ม/ตัวกรอง — จำกัดไว้กันดึงทั้งตาราง */
const DRAW_OPTIONS = 30;
const CUSTOMER_OPTIONS = 500;
/** มีรูปที่บอทยังอ่านไม่เสร็จในหน้านี้ → refresh ถี่ ๆ ให้ข้อความที่อ่านได้ (และสถานะนับยอด) ขึ้นเอง — OCR ใช้ ~5-10 วินาที/รูป */
const OCR_REFRESH_MS = 3_000;

export default async function TicketsPage({ searchParams }: PageProps) {
  const { t } = await getTranslations();
  const { access, dealers, current } = await getDealerContext();
  if (!current) return <NoDealer title={t("tickets.title")} description={t("tickets.subtitle")} />;
  // งวดที่เลยเวลาออกผลแล้วปิดรับก่อนแสดง (เผื่อบอทไม่ได้ทำงานอยู่)
  await closeExpiredDraws(prisma, { dealerId: current.id });

  // เข้ามาที่ /tickets เปล่า ๆ (เช่นกดเมนู) → ใช้ตัวกรองที่จำไว้ล่าสุดของแม่หวยนี้ (เขียนโดย <RememberTicketFilters />)
  const requested = await searchParams;
  const remembered =
    Object.keys(requested).length === 0
      ? readRememberedParams((await cookies()).get(ticketFiltersCookie(current.id))?.value)
      : null;
  const raw = remembered ?? requested;
  const params = parseListParams(raw, {
    sortable: TICKET_SORTABLE,
    defaultSort: "createdAt",
    defaultOrder: "desc",
  });

  // rules = เงื่อนไขอ่านโพยของแม่หวย (หน้า /read-rules) — ให้ตัวอย่างในหน้าต่างโพยอ่านได้ตรงกับที่ server บันทึก
  const [draws, customers, rules, dealerSettings] = await Promise.all([
    prisma.draw.findMany({
      where: { dealerId: current.id },
      orderBy: [{ drawDate: "desc" }, { createdAt: "desc" }],
      take: DRAW_OPTIONS,
      select: { id: true, name: true, status: true, lottery: true, drawDate: true },
    }),
    prisma.customer.findMany({
      where: { dealerId: current.id },
      orderBy: { name: "asc" },
      take: CUSTOMER_OPTIONS,
      select: { id: true, name: true, lakMultiplier: true },
    }),
    rulesOf(prisma, current.id),
    prisma.dealer.findUniqueOrThrow({ where: { id: current.id }, select: { aiAutoCount: true } }),
  ]);

  // ตัวกรองจาก URL (?draw=<id>&status=REVIEW) — ไม่ระบุงวด = งวดล่าสุด (ยังไม่จำจนกว่าจะเปลี่ยนงวดเอง)
  const filters = readTicketFilters(raw, draws);

  // กลุ่มของงวดนี้ + จำนวนที่ยังไม่ได้ดู — แสดงทีละกลุ่ม (ไม่ระบุ = กลุ่มที่มีโพยล่าสุด) เลือกหลายกลุ่มรวมกันได้
  const renderedAt = new Date();
  const { options: groupOptions, seen } = await loadTicketGroups(prisma, {
    userId: access.userId,
    dealerId: current.id,
    drawId: filters.drawId,
    lottery: draws.find((draw) => draw.id === filters.drawId)?.lottery ?? null,
  });
  filters.groups = resolveGroups(readGroupParam(raw), groupOptions);

  // เขียนกลุ่มที่แสดงจริงลง URL เสมอ (+ ตัวกรองที่จำไว้) — โพยใหม่จากกลุ่มอื่นเข้ามาแล้ว refresh จะไม่สลับกลุ่มเอง
  // ถ้างวดใน URL/cookie ใช้ไม่ได้ (เช่น "all" เก่า หรือถูกลบไปแล้ว) ล้างออกเพื่อให้ตามงวดล่าสุด
  const group = groupParamValue(filters.groups);
  const rawDraw = [raw.draw].flat()[0];
  const invalidDraw = !!rawDraw && rawDraw !== filters.drawId;
  if (remembered || invalidDraw || [raw.group].flat()[0] !== group) {
    redirect(toRoute(`/tickets?${buildQueryString(raw, { group, ...(invalidDraw ? { draw: null } : {}) })}`));
  }

  // โพยที่มียอดกีบไม่ลงท้าย 000 ของงวดที่กรองอยู่ — ปุ่มกรองแสดงจำนวนเสมอ ให้รู้ว่ามีต้องตรวจไหม
  // + จำนวนโพยที่มีรูปของงวดที่กรองอยู่ — แสดงบนปุ่มกรอง "มีรูป" · ทั้งสองนับเฉพาะกลุ่มที่ดูอยู่ ให้ตรงกับรายการบนจอ
  const scope = [
    { draw: { dealerId: current.id } },
    ...(filters.drawId ? [{ drawId: filters.drawId }] : []),
    ...(filters.groups ? [groupWhere(filters.groups)] : []),
  ];
  // + จำนวนโพยที่คนแก้แล้ว — แสดงบนปุ่ม "แก้ไขล่าสุด"
  // + โพยที่ยังไม่ได้ดูของแม่หวยอื่น — ป้ายบนตัวเลือกแม่หวย (แม่หวยที่ใช้อยู่ดูจากแถบกลุ่ม)
  const [oddLakIds, imageCount, editedCount, dealerUnread] = await Promise.all([
    oddLakTicketIds(prisma, current.id, filters.drawId),
    prisma.ticket.count({ where: { AND: [...scope, withImageWhere] } }),
    prisma.ticket.count({ where: { AND: [...scope, editedWhere] } }),
    dealerUnreadCounts(
      prisma,
      access.userId,
      dealers.flatMap((dealer) => (dealer.id === current.id ? [] : [dealer.id])),
    ),
  ]);
  const oddLakCount =
    filters.groups && oddLakIds.length
      ? await prisma.ticket.count({ where: { AND: [...scope, { id: { in: oddLakIds } }] } })
      : oddLakIds.length;
  const where = ticketWhere(current.id, filters, params.q, oddLakIds);

  // ผู้ดูแลระบบ: ปุ่มอ่านรูปโพยรอตรวจทั้งงวดใหม่ — เฉพาะเมื่อกรองงวดเดียวที่ยังเปิดรับ (null = ไม่แสดงปุ่ม)
  const filteredDraw = draws.find((draw) => draw.id === filters.drawId);
  const rereadDraw =
    access.isAdmin && filteredDraw?.status === "OPEN"
      ? {
          drawId: filteredDraw.id,
          drawName: filteredDraw.name,
          count: await prisma.ticket.count({ where: rereadableWhere(current.id, filteredDraw.id) }),
          limit: REREAD_DRAW_MAX,
        }
      : null;

  const page = await paginate<
    TicketRow,
    {
      id: string;
      billNo: string;
      drawId: string;
      draw: { name: string };
      customerId: string | null;
      customer: { name: string } | null;
      senderName: string | null;
      groupId: string | null;
      reads: unknown[];
      source: TicketRow["source"];
      status: TicketRow["status"];
      rawText: string;
      lakMultiplier: number;
      note: string | null;
      issues: unknown;
      image: {
        ocrStatus: TicketRow["ocrStatus"];
        ocrReader: string | null;
        editedAt: Date | null;
      } | null;
      betCount: number;
      totalLak: unknown;
      totalThb: unknown;
      createdAt: Date;
    }
  >(prisma.ticket, {
    params,
    where,
    // เรียงตามเวลา: โพยที่เวลาตรงกันถึงวินาทีเรียงต่อด้วยเลขบิล (ลำดับที่เข้ามา) — ลำดับจึงตรงกับแชท WhatsApp
    // ?edited=1 (ปุ่ม "แก้ไขล่าสุด") = ใบที่เพิ่งแก้อยู่บนสุดเสมอ ไม่สนการเรียงของตาราง
    orderBy: filters.edited
      ? [{ editedAt: "desc" }, { billNo: "desc" }]
      : params.sort === "createdAt"
        ? [{ createdAt: params.order }, { billNo: params.order }]
        : (buildOrderBy(params) ?? [{ createdAt: "desc" }, { billNo: "desc" }]),
    select: {
      id: true,
      billNo: true,
      drawId: true,
      draw: { select: { name: true } },
      customerId: true,
      customer: { select: { name: true } },
      senderName: true,
      groupId: true,
      // ผู้ใช้คนนี้เปิดหน้าตรวจโพยใบนี้แล้วหรือยัง (ตัวนับยังไม่ได้ดู)
      reads: { where: { userId: access.userId }, select: { userId: true }, take: 1 },
      source: true,
      status: true,
      rawText: true,
      lakMultiplier: true,
      note: true,
      issues: true,
      // สถานะการอ่านรูป — ตัวรูปดึงแยกทีละรูปตอนเปิดดู
      image: { select: { ocrStatus: true, ocrReader: true, editedAt: true } },
      betCount: true,
      totalLak: true,
      totalThb: true,
      createdAt: true,
    },
    map: ({ draw, customer, issues, image, reads, ...row }) => ({
      ...row,
      drawName: draw.name,
      customerName: customer?.name ?? null,
      issueCount: Array.isArray(issues) ? issues.length : 0,
      ocrStatus: image?.ocrStatus ?? null,
      ocrReader: image?.ocrReader ?? null,
      imageEditedAt: image?.editedAt?.toISOString() ?? null,
      totalLak: Number(row.totalLak),
      totalThb: Number(row.totalThb),
      createdAt: row.createdAt.toISOString(),
      isNew: reads.length === 0 && isUnread(row.createdAt, seen.get(groupKeyOf(row.groupId))),
    }),
  });

  // ตั้งค่าการอ่านของกลุ่ม WhatsApp ที่โพยในหน้านี้มาจาก (3 ตัวล่าง / สกุลเงินเริ่มต้น) — หน้าต่างโพยอ่านตัวอย่างสดตรงกับที่ server บันทึก
  const groupIds = [...new Set(page.rows.flatMap((row) => (row.groupId ? [row.groupId] : [])))];
  const groupReads: Record<string, GroupReadSettings> = Object.fromEntries(
    (groupIds.length > 0
      ? await prisma.whatsappGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, ...GROUP_READ_SELECT } })
      : []
    ).map(({ id, ...settings }) => [id, settings]),
  );

  return (
    <>
      <PageHeader
        title={t("tickets.title")}
        description={t("tickets.subtitle")}
        action={<DealerSwitcher dealers={dealers} currentId={current.id} unread={dealerUnread} />}
      />
      {page.rows.some((row) => row.ocrStatus === "PENDING") ? <LiveRefresh intervalMs={OCR_REFRESH_MS} /> : null}
      <TicketsView
        page={page}
        draws={draws.map(({ id, name, status, drawDate }) => ({ id, name, status, drawDate: drawDate.toISOString() }))}
        customers={customers}
        rules={rules}
        groupReads={groupReads}
        filters={filters}
        oddLakCount={oddLakCount}
        imageTicketCount={imageCount}
        editedTicketCount={editedCount}
        rereadDraw={rereadDraw}
        groupOptions={groupOptions}
        renderedAt={renderedAt.toISOString()}
        dealerId={current.id}
        aiAutoCount={dealerSettings.aiAutoCount}
      />
    </>
  );
}
