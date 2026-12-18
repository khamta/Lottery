import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { FileSpreadsheet, FileText, MessagesSquare } from "lucide-react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { withBasePath } from "@/config/base-path";
import { buildQueryString, toRoute } from "@/lib/query";
import { cn } from "@/lib/utils";
import { getTranslations } from "@/i18n/server";
import { DRAW_BILLS_MAX, getDrawBills } from "@/lottery/queries";
import { formatDateTimeSeconds, formatNumber } from "@/lottery/format";
import { NO_GROUP } from "../../tickets/types";
import { billGroupName } from "../types";

/**
 * รายงานตามบิล: บิลของงวดจัดกลุ่มตามกลุ่ม WhatsApp ที่ส่งมา ในกลุ่มเรียงตามวันเวลา
 * เลขบิลกดไปเปิดโพยนั้นที่หน้าโพย · ข้อมูลชุดเดียวกับไฟล์ส่งออก (getDrawBills)
 * หัวกลุ่มมีปุ่มส่งออก Excel / PDF เฉพาะบิลของกลุ่มนั้น (คีย์เอง / ไม่รู้กลุ่ม ส่งออกรวมกันเป็นกลุ่ม NO_GROUP)
 */
export async function BillsSection({
  drawId,
  ticket,
  numberQuery = "",
}: {
  drawId: string;
  ticket?: Prisma.TicketWhereInput;
  numberQuery?: string;
}) {
  const { t, intl } = await getTranslations();
  const groups = await getDrawBills(drawId, ticket);
  const exportHref = (group: (typeof groups)[number], format: "xlsx" | "pdf") =>
    withBasePath(
      `/reports/export?${buildQueryString({}, { format, draw: drawId, view: "bills", group: group.kind === "group" ? group.key : NO_GROUP })}`,
    );

  if (groups.length === 0) {
    return numberQuery ? (
      <EmptyState title={t("reports.emptySearch")} description={t("reports.emptySearchDesc", { number: numberQuery })} />
    ) : (
      <EmptyState title={t("reports.emptyBets")} description={t("reports.emptyBetsDesc")} />
    );
  }

  const count = groups.reduce((sum, group) => sum + group.bills.length, 0);
  const money = (value: number, className?: string) => (
    <TableCell className={cn("text-right tabular-nums", value === 0 && "text-muted-foreground", className)}>
      {formatNumber(value, intl)}
    </TableCell>
  );

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <section key={group.key} className="overflow-hidden rounded-xl border">
          <header className="bg-muted/40 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-3">
            <h2 className="flex items-center gap-2 font-semibold">
              <MessagesSquare className="text-muted-foreground size-4" />
              {billGroupName(group, t)}
            </h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-muted-foreground text-sm tabular-nums">
                {t("reports.billCount", { count: group.bills.length })} · {t("tickets.totalLak")}{" "}
                <span className="text-foreground font-semibold">{formatNumber(group.total.lak, intl)}</span> ·{" "}
                {t("tickets.totalThb")}{" "}
                <span className="text-foreground font-semibold">{formatNumber(group.total.thb, intl)}</span>
              </p>
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto" role="group" aria-label={t("reports.exportGroup")}>
                <Button asChild variant="outline" size="sm">
                  <a href={exportHref(group, "xlsx")} download>
                    <FileSpreadsheet /> {t("reports.exportExcel")}
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={exportHref(group, "pdf")} download>
                    <FileText /> {t("reports.exportPdf")}
                  </a>
                </Button>
              </div>
            </div>
          </header>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("tickets.billNo")}</TableHead>
                <TableHead>{t("tickets.createdAt")}</TableHead>
                <TableHead>{t("reports.customer")}</TableHead>
                <TableHead className="text-right">{t("tickets.betCount")}</TableHead>
                <TableHead className="text-right">{t("tickets.totalLak")}</TableHead>
                <TableHead className="text-right">{t("tickets.totalThb")}</TableHead>
                <TableHead>{t("tickets.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {group.bills.map((bill) => (
                <TableRow key={bill.id}>
                  <TableCell className="font-medium whitespace-nowrap tabular-nums">
                    <Link
                      className="hover:underline"
                      href={toRoute(`/tickets?${buildQueryString({}, { draw: drawId, q: bill.billNo })}`)}
                    >
                      {bill.billNo}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDateTimeSeconds(bill.createdAt, intl)}</TableCell>
                  <TableCell className={bill.name ? undefined : "text-muted-foreground"}>
                    {bill.name ?? t("reports.noCustomer")}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(bill.betCount, intl)}</TableCell>
                  {money(bill.lak)}
                  {money(bill.thb)}
                  <TableCell>
                    <Badge variant={bill.status === "CONFIRMED" ? "success" : "warning"}>
                      {t(`tickets.status${bill.status}`)}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ))}
      {count === DRAW_BILLS_MAX ? (
        <p className="text-muted-foreground text-sm">{t("reports.billsMax", { count: DRAW_BILLS_MAX })}</p>
      ) : null}
    </div>
  );
}
