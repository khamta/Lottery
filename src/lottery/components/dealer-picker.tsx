"use client";

import * as React from "react";
import { Check, ChevronDown, Search, Store, X } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/client";
import { cn } from "@/lib/utils";
import type { DealerOption } from "@/lottery/dealer";

/** ตัวเลขบนป้ายยังไม่ได้ดู — เกินนี้แสดง 99+ (แบบเดียวกับแถบกลุ่มของหน้าโพย) */
const BADGE_MAX = 99;

/** ป้ายชื่อแม่หวยในตัวเลือก — ของคนอื่น (ผู้ดูแลระบบเห็น) ต่อท้ายชื่อเจ้าของ */
export function dealerLabel(dealer: DealerOption): string {
  return dealer.ownerName ? `${dealer.name} · ${dealer.ownerName}` : dealer.name;
}

/** กรองรายชื่อแม่หวยตามคำค้น — รองรับทั้งชื่อแม่หวยและชื่อเจ้าของ และแยกหลายคำด้วยช่องว่าง */
export function filterDealers(dealers: readonly DealerOption[], query: string): DealerOption[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...dealers];
  return dealers.filter((dealer) => {
    const haystack = `${dealer.name} ${dealer.ownerName ?? ""}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

type PickerOption = { id: string | null; label: string; unread: number };

export type DealerPickerProps = {
  dealers: DealerOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** ตัวเลือก "ไม่เลือก" (เช่น ไม่อ่านกลุ่มนี้ในหน้า WhatsApp) — ไม่ส่ง = บังคับเลือกแม่หวย */
  noneLabel?: string;
  /** จำนวนโพยที่ยังไม่ได้ดูของแต่ละแม่หวย — แม่หวยที่เลือกอยู่จะไม่แสดงป้าย */
  unread?: Record<string, number>;
  /** แสดงไอคอนร้าน + จุดแจ้งเตือนเมื่อแม่หวยอื่นมีโพยใหม่ */
  showIcon?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  title?: string;
  align?: "start" | "center" | "end";
  triggerClassName?: string;
};

/**
 * ตัวเลือกแม่หวยแบบเลื่อนและค้นหาได้ — ใช้ได้ทั้งหัวหน้าของระบบหวย (DealerSwitcher) และตารางผูกกลุ่ม WhatsApp
 * ใช้ DropdownMenu (Radix Portal + Popper) เป็นกรอบลอย แล้วคุมช่องค้นหา + รายการเลื่อนเองเพื่อไม่ให้ typeahead ของเมนูแย่งโฟกัส
 */
export function DealerPicker({
  dealers,
  value,
  onChange,
  noneLabel,
  unread,
  showIcon = false,
  disabled = false,
  ariaLabel,
  title,
  align = "end",
  triggerClassName,
}: DealerPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const optionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const othersUnread = React.useMemo(
    () =>
      unread
        ? dealers.reduce((sum, dealer) => sum + (dealer.id === value ? 0 : (unread[dealer.id] ?? 0)), 0)
        : 0,
    [dealers, unread, value],
  );

  const currentDealer = React.useMemo(
    () => (value ? dealers.find((dealer) => dealer.id === value) ?? null : null),
    [dealers, value],
  );
  const triggerLabel = currentDealer ? dealerLabel(currentDealer) : (noneLabel ?? "");

  const options = React.useMemo<PickerOption[]>(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const items: PickerOption[] = [];

    if (noneLabel) {
      const noneHaystack = noneLabel.toLowerCase();
      if (terms.length === 0 || terms.every((term) => noneHaystack.includes(term))) {
        items.push({ id: null, label: noneLabel, unread: 0 });
      }
    }

    for (const dealer of filterDealers(dealers, query)) {
      // แม่หวยที่ใช้อยู่ไม่แสดงตัวเลข: ดูได้จากแถบกลุ่มของหน้าโพยซึ่งลดทันทีที่เปิดดู (ตัวเลขตรงนี้จะค้างจนกว่าหน้าจะโหลดใหม่)
      const count = dealer.id === value ? 0 : (unread?.[dealer.id] ?? 0);
      items.push({ id: dealer.id, label: dealerLabel(dealer), unread: count });
    }
    return items;
  }, [dealers, noneLabel, query, unread, value]);

  const scrollOptionIntoView = React.useCallback((index: number) => {
    const el = optionRefs.current[index];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (!nextOpen) {
        setQuery("");
        return;
      }
      const selectedIdx = dealers.findIndex((dealer) => dealer.id === value);
      const initialIdx = selectedIdx >= 0 ? selectedIdx + (noneLabel ? 1 : 0) : 0;
      setActiveIndex(initialIdx);
    },
    [dealers, noneLabel, value],
  );

  // เปิดเมนูแล้วเลื่อนให้รายการที่เลือกอยู่โผล่ในกรอบทันที และโฟกัสช่องค้นหาบนจอคอม
  React.useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const idx = options.findIndex((option) => option.id === value);
      if (idx >= 0) scrollOptionIntoView(idx);
      // จอคอม (เมาส์/คีย์บอร์ด) โฟกัสช่องค้นหาทันทีให้พิมพ์ได้เลย — มือถือไม่เด้งคีย์บอร์ดบังรายการที่เลื่อนดูได้
      if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches) {
        inputRef.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
    // ตั้งใจรันเฉพาะตอนเปิดเมนู ไม่เลื่อนซ้ำระหว่างพิมพ์ค้นหา
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = React.useCallback(
    (id: string | null) => {
      setOpen(false);
      setQuery("");
      if (id !== value) onChange(id);
    },
    [onChange, value],
  );

  const handleQueryChange = (next: string) => {
    setQuery(next);
    setActiveIndex(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      if (options.length === 0) return;
      const next = (activeIndex + 1) % options.length;
      setActiveIndex(next);
      scrollOptionIntoView(next);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (options.length === 0) return;
      const next = (activeIndex - 1 + options.length) % options.length;
      setActiveIndex(next);
      scrollOptionIntoView(next);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const target = options[activeIndex];
      if (target) choose(target.id);
      return;
    }

    // กัน Radix DropdownMenu ดักตัวอักษรไปทำ typeahead และแย่งโฟกัสจากช่องค้นหา
    event.stopPropagation();
  };

  const searchPlaceholder = t("dealers.search");

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          title={title}
          className={cn(
            "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-sm outline-none transition-[color,box-shadow]",
            "disabled:cursor-not-allowed disabled:opacity-50",
            "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40",
            triggerClassName,
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {showIcon ? (
              <span className="relative shrink-0">
                <Store className="size-4 text-muted-foreground" aria-hidden />
                {othersUnread ? (
                  <span aria-hidden className="absolute -top-1 -right-1 size-2 rounded-full bg-primary" />
                ) : null}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-left">{triggerLabel}</span>
          </span>
          <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align={align}
        collisionPadding={8}
        className="flex max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height,22rem))] w-[var(--radix-dropdown-menu-trigger-width)] min-w-60 max-w-[calc(100vw-1rem)] flex-col p-0"
      >
        <div className="shrink-0 border-b p-1.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => handleQueryChange(event.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="h-8 pr-8 pl-8 text-sm shadow-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  handleQueryChange("");
                  inputRef.current?.focus();
                }}
                aria-label={t("table.clearSearch")}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </div>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className="scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
        >
          {options.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("dealers.searchEmpty")}</p>
          ) : (
            options.map((option, index) => {
              const selected = option.id === value;
              const active = index === activeIndex;
              return (
                <button
                  key={option.id ?? "__none__"}
                  ref={(el) => {
                    optionRefs.current[index] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  title={option.label}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option.id)}
                  className={cn(
                    "relative flex w-full cursor-pointer items-center gap-2 rounded-sm py-2 pr-8 pl-2 text-left text-sm outline-none select-none sm:py-1.5",
                    active && "bg-accent text-accent-foreground",
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate">{option.label}</span>
                    {option.unread ? (
                      <span
                        aria-label={t("dealers.unread", { count: option.unread })}
                        className="min-w-5 shrink-0 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-semibold text-primary-foreground tabular-nums"
                      >
                        {option.unread > BADGE_MAX ? `${BADGE_MAX}+` : option.unread}
                      </span>
                    ) : null}
                  </span>
                  {selected ? (
                    <span className="absolute right-2 flex size-3.5 items-center justify-center">
                      <Check className="size-4" aria-hidden />
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
