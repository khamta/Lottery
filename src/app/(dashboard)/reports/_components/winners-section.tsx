import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { Trophy } from "lucide-react";

import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { getTranslations } from "@/i18n/server";
import { buildQueryString, toRoute } from "@/lib/query";
import { currencyKey, digitsKey, positionKey } from "@/lottery/labels";
import { WINNING_BETS_MAX, getWinningBets } from "@/lottery/queries";
import { addMoney, emptyMoney, type WinningKey } from "@/lottery/report";
import { formatNumber } from "@/lottery/format";
import { matchesReportNumber } from "../filters";

/** รายการแทงที่ถูกรางวัลของงวด พร้อมเลขบิล ลิงก์เปิดโพย และยอดรวม — ใช้ไล่จ่ายเงินรายคน (ยังไม่คูณอัตราจ่าย) */
export async function WinnersSection({
  drawId,
  keys,
  ticket,
  numberQuery = "",
}: {
  drawId: string;
  /** null = ยังไม่ได้กรอกผล */
  keys: WinningKey[] | null;
  /** เฉพาะโพยของกลุ่มที่เลือก — ไม่มี = ทั้งงวด */
  ticket?: Prisma.TicketWhereInput;
  numberQuery?: string;
}) {
  const { t, intl } = await getTranslations();

  if (!keys) {
    return <EmptyState icon={Trophy} title={t("reports.noResult")} description={t("reports.noResultDesc")} />;
  }

  const bets = await getWinningBets(drawId, keys, ticket);
  if (bets.length === 0) {
    return <EmptyState icon={Trophy} title={t("reports.emptyWinners")} description={t("reports.emptyWinnersDesc")} />;
  }

  const filtered = numberQuery ? bets.filter((bet) => matchesReportNumber(bet.number, numberQuery)) : bets;
  if (filtered.length === 0) {
    return (
      <EmptyState
        icon={Trophy}
        title={t("reports.emptySearch")}
        description={t("reports.emptySearchDesc", { number: numberQuery })}
      />
    );
  }

  const ticketCount = new Set(filtered.map((bet) => bet.ticketId)).size;
  const totals = filtered.reduce((sum, bet) => addMoney(sum, bet.currency, bet.amount), emptyMoney());

  return (
    <div className="space-y-3">
      <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-sm">
        <span className="font-medium tabular-nums">
          {t("reports.winnersSummary", {
            bets: formatNumber(filtered.length, intl),
            tickets: formatNumber(ticketCount, intl),
          })}
        </span>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <span className="text-muted-foreground">
            {t("tickets.totalLak")}{" "}
            <span className="text-foreground font-semibold">{formatNumber(totals.lak, intl)}</span>
          </span>
          <span className="text-muted-foreground">
            {t("tickets.totalThb")}{" "}
            <span className="text-foreground font-semibold">{formatNumber(totals.thb, intl)}</span>
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead>{t("tickets.billNo")}</TableHead>
              <TableHead>{t("reports.customer")}</TableHead>
              <TableHead>{t("lottery.number")}</TableHead>
              <TableHead>{t("reports.type")}</TableHead>
              <TableHead>{t("reports.currency")}</TableHead>
              <TableHead className="text-right">{t("reports.amount")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((bet) => (
              <TableRow key={bet.id}>
                <TableCell className="font-medium whitespace-nowrap tabular-nums">
                  <Link
                    className="hover:underline"
                    href={toRoute(`/tickets?${buildQueryString({}, { draw: drawId, q: bet.billNo })}`)}
                  >
                    {bet.billNo}
                  </Link>
                  {bet.groupName ? (
                    <span className="text-muted-foreground block text-xs font-normal">{bet.groupName}</span>
                  ) : null}
                </TableCell>
                <TableCell className={bet.customerName ? "font-medium" : "text-muted-foreground"}>
                  {bet.customerName ?? t("reports.noCustomer")}
                </TableCell>
                <TableCell className="text-base font-semibold tabular-nums">{bet.number}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {t(digitsKey[bet.digits] ?? "lottery.digits2")} {t(positionKey[bet.position])}
                </TableCell>
                <TableCell>{t(currencyKey[bet.currency])}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {formatNumber(bet.amount, intl)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={4}>{t("lottery.totalAll")}</TableCell>
              <TableCell className="text-muted-foreground text-right text-xs">
                {t("tickets.totalLak")} / {t("tickets.totalThb")}
              </TableCell>
              <TableCell className="text-right whitespace-nowrap tabular-nums">
                {formatNumber(totals.lak, intl)} / {formatNumber(totals.thb, intl)}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      {bets.length === WINNING_BETS_MAX ? (
        <p className="text-xs text-muted-foreground">{t("reports.truncated", { count: WINNING_BETS_MAX })}</p>
      ) : null}
    </div>
  );
}
