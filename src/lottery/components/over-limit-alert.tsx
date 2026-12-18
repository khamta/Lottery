"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { startRouteProgress } from "@/components/shared/route-progress";
import { useI18n } from "@/i18n/client";
import { toRoute } from "@/lib/query";
import { checkOverLimits } from "@/app/(dashboard)/limits/alerts/actions";
import { formatNumber } from "@/lottery/format";
import { currencyKey, digitsKey, positionKey } from "@/lottery/labels";
import {
  buildAckMap,
  findUnacknowledgedAlerts,
  OVER_LIMIT_CHECK_EVENT,
  OVER_LIMIT_POLL_MS,
  pruneAckMap,
  type AckMap,
  type DrawOverLimitAlert,
} from "@/lottery/over-limit-alert";

const storageKey = (dealerId: string) => `over-limit-ack:${dealerId}`;

function readAck(dealerId: string): AckMap {
  try {
    const raw = window.sessionStorage.getItem(storageKey(dealerId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as AckMap) : {};
  } catch {
    return {};
  }
}

function writeAck(dealerId: string, ack: AckMap) {
  try {
    window.sessionStorage.setItem(storageKey(dealerId), JSON.stringify(ack));
  } catch {
    // sessionStorage ใช้งานไม่ได้ (เช่น private mode บางรุ่น) — ข้ามไป
  }
}

/**
 * ป๊อปอัพแจ้งเตือนเลขเกินเพดานอั้นของแม่หวยที่เลือกอยู่ (ทำงานทุกหน้าของระบบหวยผ่าน <DealerSwitcher />)
 * - ตรวจเมื่อเปิดหน้า, เมื่อแท็บกลับมาแสดง, ทุก 15 วินาที (จับโพยจากบอท WhatsApp/OCR) และทันทีเมื่อบันทึกโพย/เพดาน
 * - กดรับทราบแล้วจะไม่เด้งซ้ำ จนกว่าจะมีเลขใหม่เกินเพดาน หรือเลขเดิมมียอดเกินเพิ่มขึ้น
 */
export function OverLimitAlert({ dealerId }: { dealerId: string }) {
  const { t, intl } = useI18n();
  const router = useRouter();
  const [alerts, setAlerts] = React.useState<DrawOverLimitAlert[]>([]);
  const latestAllRef = React.useRef<DrawOverLimitAlert[]>([]);
  const inFlightRef = React.useRef(false);

  const check = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const result = await checkOverLimits({});
      if (!result.ok || result.data.dealerId !== dealerId) return;

      const all = result.data.draws;
      latestAllRef.current = all;

      const ack = pruneAckMap(readAck(dealerId), all);
      writeAck(dealerId, ack);

      const unacked = findUnacknowledgedAlerts(all, ack);
      if (unacked.length > 0) setAlerts(unacked);
      else if (all.length === 0) setAlerts([]);
    } catch {
      // เน็ตหลุด/เซิร์ฟเวอร์ปิดชั่วคราว — รอบถัดไปค่อยตรวจใหม่
    } finally {
      inFlightRef.current = false;
    }
  }, [dealerId]);

  React.useEffect(() => {
    // เปลี่ยนแม่หวย = ปิดป๊อปอัพของแม่หวยเดิมก่อนแล้วตรวจของแม่หวยใหม่
    setAlerts([]);
    latestAllRef.current = [];

    let timer: ReturnType<typeof setInterval> | undefined;

    const start = () => {
      void check();
      clearInterval(timer);
      timer = setInterval(() => void check(), OVER_LIMIT_POLL_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else clearInterval(timer);
    };

    const onTrigger = () => {
      void check();
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener(OVER_LIMIT_CHECK_EVENT, onTrigger);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(OVER_LIMIT_CHECK_EVENT, onTrigger);
    };
  }, [check]);

  function acknowledge() {
    writeAck(dealerId, buildAckMap(latestAllRef.current));
    setAlerts([]);
  }

  function viewReport(drawId: string) {
    acknowledge();
    startRouteProgress();
    router.push(toRoute(`/reports?draw=${drawId}&view=limits`));
  }

  const totalCount = alerts.reduce((sum, draw) => sum + draw.items.length, 0);
  const firstDrawId = alerts[0]?.drawId;

  return (
    <Dialog open={alerts.length > 0} onOpenChange={(open) => !open && acknowledge()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <TriangleAlert className="size-5 shrink-0" />
            {t("limits.alertTitle")}
          </DialogTitle>
          <DialogDescription>{t("limits.alertDesc", { count: formatNumber(totalCount, intl) })}</DialogDescription>
        </DialogHeader>

        <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
          {alerts.map((draw) => (
            <section key={draw.drawId} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{draw.drawName}</h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => viewReport(draw.drawId)}
                >
                  {t("limits.alertViewDraw")}
                  <ExternalLink className="size-3.5" />
                </Button>
              </div>
              <div className="overflow-hidden rounded-lg border border-destructive/30">
                <Table>
                  <TableHeader className="bg-destructive/5">
                    <TableRow>
                      <TableHead>{t("lottery.number")}</TableHead>
                      <TableHead>{t("reports.type")}</TableHead>
                      <TableHead>{t("reports.currency")}</TableHead>
                      <TableHead className="text-right">{t("reports.stake")}</TableHead>
                      <TableHead className="text-right">{t("reports.limit")}</TableHead>
                      <TableHead className="text-right">{t("reports.excess")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {draw.items.map((row) => (
                      <TableRow key={`${row.digits}-${row.number}-${row.position}-${row.currency}`}>
                        <TableCell className="font-semibold tabular-nums">{row.number}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {t(digitsKey[row.digits] ?? "lottery.digits2")} {t(positionKey[row.position])}
                        </TableCell>
                        <TableCell>{t(currencyKey[row.currency])}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatNumber(row.amount, intl)}</TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">
                          {formatNumber(row.limit, intl)}
                        </TableCell>
                        <TableCell className="text-right font-semibold text-destructive tabular-nums">
                          {formatNumber(row.excess, intl)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          ))}
        </div>

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={acknowledge}>
            {t("limits.alertDismiss")}
          </Button>
          {firstDrawId ? (
            <Button asChild variant="destructive" className="w-full sm:w-auto" onClick={acknowledge}>
              <Link href={toRoute(`/reports?draw=${firstDrawId}&view=limits`)}>{t("limits.alertViewReport")}</Link>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
