"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";

import { beginMutation } from "@/components/shared/mutation-overlay";
import { startRouteProgress } from "@/components/shared/route-progress";
import { useI18n } from "@/i18n/client";
import { handleResult } from "@/lib/notify";
import { toRoute } from "@/lib/query";
import { selectDealer } from "@/app/(dashboard)/dealers/actions";
import type { DealerOption } from "@/lottery/dealer";
import { DealerPicker } from "./dealer-picker";
import { OverLimitAlert } from "./over-limit-alert";

/**
 * สลับแม่หวยที่ทำงานอยู่ — ไม่ใช่การเขียนรายการในตาราง จึงไม่ผ่าน mutate() แต่เปิดม่านโหลดด้วย beginMutation()
 * หลังสลับจะล้างตัวกรองใน URL (?draw=...) เพราะเป็นงวดของแม่หวยเดิม
 */
export function useSwitchDealer() {
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = React.useTransition();

  const switchTo = React.useCallback(
    (id: string) => {
      const end = beginMutation("dealers.switching");
      startTransition(async () => {
        try {
          const result = await selectDealer({ id });
          if (!handleResult(result)) return;
          startRouteProgress();
          router.replace(toRoute(pathname), { scroll: false });
          router.refresh();
        } finally {
          end();
        }
      });
    },
    [router, pathname],
  );

  return { switchTo, isPending };
}

/**
 * ตัวเลือกแม่หวยบนหัวหน้าของระบบหวย — ข้อมูลทั้งหน้าเปลี่ยนตามแม่หวยที่เลือก
 * unread = จำนวนโพยที่ยังไม่ได้ดูของแต่ละแม่หวย (dealerUnreadCounts) — ป้ายตัวเลขหลังชื่อแม่หวยอื่น
 * และจุดบนไอคอนเมื่อแม่หวยอื่นมีโพยใหม่ (ไม่ต้องเปิดรายการก็รู้ว่าควรสลับไปดู) · ไม่ส่งมา = ไม่แสดง
 */
export function DealerSwitcher({
  dealers,
  currentId,
  unread,
}: {
  dealers: DealerOption[];
  currentId: string;
  unread?: Record<string, number>;
}) {
  const { t } = useI18n();
  const { switchTo, isPending } = useSwitchDealer();
  const othersUnread = unread
    ? dealers.reduce((sum, dealer) => sum + (dealer.id === currentId ? 0 : (unread[dealer.id] ?? 0)), 0)
    : 0;

  return (
    <>
      <OverLimitAlert dealerId={currentId} />
      <DealerPicker
        dealers={dealers}
        value={currentId}
        onChange={(id) => id && id !== currentId && switchTo(id)}
        unread={unread}
        showIcon
        disabled={isPending}
        ariaLabel={t("dealers.current")}
        title={othersUnread ? t("dealers.othersUnread", { count: othersUnread }) : undefined}
        align="end"
        triggerClassName="sm:w-52"
      />
    </>
  );
}
