"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { EllipsisVertical, Pencil, Trash2 } from "lucide-react";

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
import { ocrModelLabel } from "@/lottery/ai-models";
import type { AiTrainingRow } from "../types";

type ColumnOptions = {
  t: (key: string, params?: Record<string, string | number>) => string;
  intl: string;
  onEdit: (row: AiTrainingRow) => void;
  onDelete: (row: AiTrainingRow) => void;
  onToggle: (row: AiTrainingRow) => void;
};

function PromptSwitch({ row, t, onToggle }: { row: AiTrainingRow; t: ColumnOptions["t"]; onToggle: () => void }) {
  const on = row.useInPrompt;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={t("aiTraining.useInPrompt")}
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

export function getAiTrainingColumns({
  t,
  intl,
  onEdit,
  onDelete,
  onToggle,
}: ColumnOptions): ColumnDef<AiTrainingRow>[] {
  return [
    {
      id: "preview",
      header: t("aiTraining.slip"),
      enableSorting: false,
      cell: ({ row }) => {
        const lines = row.original.groundTruth.split("\n").filter(Boolean);
        return (
          <button
            type="button"
            onClick={() => onEdit(row.original)}
            className="flex items-center gap-3 text-left hover:opacity-80"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/ai-training/image/${row.original.id}`}
              alt={row.original.senderName || t("aiTraining.slip")}
              loading="lazy"
              className="size-12 shrink-0 rounded-md border bg-muted object-cover"
            />
            <div className="min-w-0 max-w-xs space-y-0.5">
              <p className="truncate font-medium">{row.original.senderName || t("aiTraining.unknownSender")}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {lines[0] ?? "-"}
                {lines.length > 1 ? ` (+${lines.length - 1})` : ""}
              </p>
              {row.original.note ? (
                <p className="truncate text-xs text-primary" title={row.original.note}>
                  {row.original.note}
                </p>
              ) : null}
            </div>
          </button>
        );
      },
    },
    {
      id: "aiModel",
      accessorKey: "aiModel",
      header: t("aiTraining.aiModel"),
      enableSorting: true,
      cell: ({ row }) =>
        row.original.aiModel ? (
          <Badge variant="outline">{ocrModelLabel(row.original.aiModel)}</Badge>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
    {
      id: "wasCorrected",
      accessorKey: "wasCorrected",
      header: t("aiTraining.result"),
      enableSorting: true,
      cell: ({ row }) =>
        row.original.wasCorrected ? (
          <Badge variant="warning">{t("aiTraining.statusCorrected")}</Badge>
        ) : (
          <Badge variant="success">{t("aiTraining.statusExact")}</Badge>
        ),
    },
    {
      id: "accuracy",
      accessorKey: "accuracy",
      header: t("aiTraining.accuracy"),
      enableSorting: true,
      cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.accuracy}%</span>,
    },
    {
      id: "useInPrompt",
      header: t("aiTraining.useInPrompt"),
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <PromptSwitch row={row.original} t={t} onToggle={() => onToggle(row.original)} />
          <span className="text-xs text-muted-foreground">
            {row.original.useInPrompt ? t("aiTraining.promptOn") : t("aiTraining.promptOff")}
          </span>
        </div>
      ),
    },
    {
      id: "updatedAt",
      accessorKey: "updatedAt",
      header: t("aiTraining.updatedAt"),
      enableSorting: true,
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">{formatDate(row.original.updatedAt, intl)}</span>
      ),
    },
    {
      id: "actions",
      enableSorting: false,
      header: "",
      cell: ({ row }) => (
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
              <DropdownMenuItem onClick={() => onEdit(row.original)}>
                <Pencil /> {t("common.edit")}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => onDelete(row.original)}>
                <Trash2 /> {t("common.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ];
}
