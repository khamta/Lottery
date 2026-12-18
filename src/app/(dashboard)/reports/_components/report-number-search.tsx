"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Hash, Loader2, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { startRouteProgress } from "@/components/shared/route-progress";
import { useI18n } from "@/i18n/client";
import { buildQueryString, toRoute } from "@/lib/query";

/**
 * ช่องค้นหาเลขที่แทงในหน้ารายงาน — เขียนค่าลง URL (?number=) แบบ debounce
 * ใช้ได้กับทุกมุมมอง (เลข 2 ตัว / 3 ตัว / ตามลูกค้า / ตามบิล / เกินอั้น / ถูกรางวัล)
 */
export function ReportNumberSearch({ value: initial, delay = 300 }: { value: string; delay?: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [value, setValue] = React.useState(initial);
  const [isPending, startTransition] = React.useTransition();

  // URL เปลี่ยนจากทางอื่น (เช่นกดย้อนกลับ) ให้ช่องค้นหาตามไปด้วย
  React.useEffect(() => setValue(initial), [initial]);

  const navigate = React.useCallback(
    (next: string) => {
      const qs = buildQueryString(searchParams, { number: next || null });
      startRouteProgress();
      startTransition(() => router.replace(toRoute(`${pathname}?${qs}`), { scroll: false }));
    },
    [pathname, router, searchParams],
  );

  React.useEffect(() => {
    if (value === initial) return;
    const timer = setTimeout(() => navigate(value), delay);
    return () => clearTimeout(timer);
  }, [value, initial, delay, navigate]);

  const placeholder = t("reports.searchNumber");

  return (
    <div className="relative w-full sm:w-52">
      <Hash className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        inputMode="numeric"
        maxLength={3}
        value={value}
        onChange={(event) => setValue(event.target.value.replace(/\D/g, "").slice(0, 3))}
        onKeyDown={(event) => {
          if (event.key === "Enter" && value !== initial) navigate(value);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        title={t("reports.searchNumberHint")}
        className="h-8 pr-8 pl-8 tabular-nums"
      />
      {isPending ? (
        <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
      ) : value ? (
        <button
          type="button"
          onClick={() => {
            setValue("");
            navigate("");
            inputRef.current?.focus();
          }}
          aria-label={t("table.clearSearch")}
          className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
