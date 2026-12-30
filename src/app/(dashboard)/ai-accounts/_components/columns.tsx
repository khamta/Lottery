"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { EllipsisVertical, Pencil, RotateCcw, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, formatDate } from "@/lib/utils";
import { AI_PROVIDER_LABELS, dbProviderToAi } from "@/lottery/ai-models";
import { formatNumber } from "@/lottery/format";
import type { AiAccountRow } from "../types";

type ColumnOptions = {
  t: (key: string, params?: Record<string, string | number>) => string;
  intl: string;
  onEdit: (row: AiAccountRow) => void;
  onDelete: (row: AiAccountRow) => void;
  onToggle: (row: AiAccountRow) => void;
  onReset: (row: AiAccountRow) => void;
};

function EnabledSwitch({ row, t, onToggle }: { row: AiAccountRow; t: ColumnOptions["t"]; onToggle: () => void }) {
  const on = row.enabled;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={t("aiAccounts.enabled")}
      onClick={onToggle}
      className="group inline-flex items-center gap-2 rounded-md text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
          on ? "bg-primary" : "bg-input",
        )}
      >
        <span
          className={cn(
            "pointer-events-none block size-4 rounded-full bg-background shadow-sm transition-transform",
            on ? "translate-x-4" : "translate-x-0",
          )}
        />
      </span>
    </button>
  );
}

export function getAiAccountColumns({
  t,
  intl,
  onEdit,
  onDelete,
  onToggle,
  onReset,
}: ColumnOptions): ColumnDef<AiAccountRow>[] {
  const now = Date.now();

  return [
    {
      id: "priority",
      accessorKey: "priority",
      header: t("aiAccounts.priority"),
      enableSorting: true,
      cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.priority}</span>,
    },
    {
      id: "name",
      accessorKey: "name",
      header: t("aiAccounts.name"),
      enableSorting: true,
      cell: ({ row }) => (
        <div className="min-w-44 space-y-0.5">
          <p className="font-medium">{row.original.name}</p>
          <p className="font-mono text-xs text-muted-foreground">
            {row.original.maskedKey}
            {row.original.host ? ` · ${row.original.host}` : ""}
          </p>
        </div>
      ),
    },
    {
      id: "provider",
      accessorKey: "provider",
      header: t("aiAccounts.provider"),
      enableSorting: true,
      cell: ({ row }) => <Badge variant="outline">{AI_PROVIDER_LABELS[dbProviderToAi(row.original.provider)]}</Badge>,
    },
    {
      id: "status",
      header: t("aiAccounts.status"),
      enableSorting: false,
      cell: ({ row }) => {
        const paused = row.original.pausedUntil && new Date(row.original.pausedUntil).getTime() > now;
        if (!row.original.enabled) {
          return (
            <div className="flex items-center gap-2">
              <EnabledSwitch row={row.original} t={t} onToggle={() => onToggle(row.original)} />
              <Badge variant="secondary">{t("aiAccounts.statusDisabled")}</Badge>
            </div>
          );
        }
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <EnabledSwitch row={row.original} t={t} onToggle={() => onToggle(row.original)} />
              {paused ? (
                <Badge variant="destructive">{t("aiAccounts.statusPaused")}</Badge>
              ) : (
                <Badge variant="success">{t("aiAccounts.statusReady")}</Badge>
              )}
            </div>
            {paused && row.original.pausedUntil ? (
              <p className="text-xs text-muted-foreground">
                {t("aiAccounts.pausedUntil", { time: formatDate(row.original.pausedUntil, intl) })}
              </p>
            ) : null}
            {row.original.lastError ? (
              <p className="max-w-xs truncate text-xs text-destructive" title={row.original.lastError}>
                {row.original.lastError}
              </p>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "dealerCount",
      header: t("aiAccounts.dealers"),
      enableSorting: false,
      cell: ({ row }) => <span className="tabular-nums">{formatNumber(row.original.dealerCount, intl)}</span>,
    },
    {
      id: "updatedAt",
      accessorKey: "updatedAt",
      header: t("aiAccounts.updatedAt"),
      enableSorting: true,
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">{formatDate(row.original.updatedAt, intl)}</span>
      ),
    },
    {
      id: "actions",
      enableSorting: false,
      header: "",
      cell: ({ row }) => {
        const hasPauseOrError = Boolean(row.original.pausedUntil || row.original.lastError);
        return (
          <div className="flex justify-end">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={t("table.rowMenu")}>
                  <EllipsisVertical className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t("common.manage")}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {hasPauseOrError ? (
                  <DropdownMenuItem onClick={() => onReset(row.original)}>
                    <RotateCcw /> {t("aiAccounts.resetStatus")}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onClick={() => onEdit(row.original)}>
                  <Pencil /> {t("common.edit")}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => onDelete(row.original)}>
                  <Trash2 /> {t("common.delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    },
  ];
}
