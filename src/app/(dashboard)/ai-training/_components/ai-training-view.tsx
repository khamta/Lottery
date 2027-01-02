"use client";

import * as React from "react";
import { Download, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable } from "@/components/shared/data-table";
import { useOptimisticList } from "@/hooks/use-optimistic-list";
import { useI18n } from "@/i18n/client";
import type { UpdateTrainingSampleInput } from "@/lib/validations/ai-training";
import { computeSlipAccuracy } from "@/lottery/ai-training-utils";
import type { Paginated } from "@/types";
import {
  deleteTrainingSample,
  deleteTrainingSamples,
  toggleTrainingSample,
  updateTrainingSample,
} from "../actions";
import type { AiTrainingRow } from "../types";
import { AiTrainingDialog } from "./ai-training-dialog";
import { getAiTrainingColumns } from "./columns";

export function AiTrainingView({
  page,
  totalSamples,
}: {
  page: Paginated<AiTrainingRow>;
  totalSamples: number;
}) {
  const { t, intl } = useI18n();
  const { rows, isPending, mutate } = useOptimisticList(page.rows);

  const [editing, setEditing] = React.useState<AiTrainingRow | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<AiTrainingRow | null>(null);
  const [bulkDeleting, setBulkDeleting] = React.useState<{ rows: AiTrainingRow[]; clear: () => void } | null>(null);

  const columns = React.useMemo(
    () =>
      getAiTrainingColumns({
        t,
        intl,
        onEdit: (row) => {
          setEditing(row);
          setFormOpen(true);
        },
        onDelete: (row) => setDeleting(row),
        onToggle: (row) =>
          mutate({
            patch: { type: "update", item: { ...row, useInPrompt: !row.useInPrompt } },
            action: () => toggleTrainingSample({ id: row.id, useInPrompt: !row.useInPrompt }),
          }),
      }),
    [t, intl, mutate],
  );

  function handleSave(values: UpdateTrainingSampleInput) {
    if (!editing) return;
    const { wasCorrected, accuracy } = computeSlipAccuracy(editing.aiText, values.groundTruth);
    mutate({
      patch: {
        type: "update",
        item: {
          ...editing,
          groundTruth: values.groundTruth,
          note: values.note || null,
          useInPrompt: values.useInPrompt,
          wasCorrected,
          accuracy,
          updatedAt: new Date().toISOString(),
        },
      },
      action: () => updateTrainingSample(values),
    });
    setFormOpen(false);
  }

  function handleDelete(row: AiTrainingRow) {
    mutate({
      patch: { type: "delete", id: row.id },
      action: () => deleteTrainingSample({ id: row.id }),
    });
    setDeleting(null);
  }

  function handleBulkDelete() {
    if (!bulkDeleting) return;
    const ids = bulkDeleting.rows.map((row) => row.id);
    const { clear } = bulkDeleting;
    mutate({
      patch: { type: "delete-many", ids },
      action: () => deleteTrainingSamples({ ids }),
    });
    clear();
    setBulkDeleting(null);
  }

  return (
    <>
      <DataTable
        columns={columns}
        page={{ ...page, rows }}
        pending={isPending}
        selectable
        searchPlaceholderKey="aiTraining.search"
        emptyTitleKey="aiTraining.empty"
        emptyDescriptionKey="aiTraining.emptyDesc"
        bulkActions={({ rows: selected, clear }) => (
          <Button variant="destructive" size="sm" onClick={() => setBulkDeleting({ rows: selected, clear })}>
            <Trash2 /> {t("common.deleteSelected")}
          </Button>
        )}
        toolbar={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={totalSamples === 0}>
                <Download /> {t("aiTraining.export")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <a href="/ai-training/export?format=messages" download>
                  {t("aiTraining.exportMessages")}
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href="/ai-training/export?format=messages&onlyCorrected=1" download>
                  {t("aiTraining.exportCorrected")}
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href="/ai-training/export?format=raw" download>
                  {t("aiTraining.exportRaw")}
                </a>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <AiTrainingDialog open={formOpen} onOpenChange={setFormOpen} sample={editing} onSubmit={handleSave} />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("aiTraining.deleteTitle")}
        description={t("aiTraining.deleteDesc")}
        confirmText={t("common.delete")}
        onConfirm={() => {
          if (deleting) handleDelete(deleting);
        }}
      />

      <ConfirmDialog
        open={!!bulkDeleting}
        onOpenChange={(open) => !open && setBulkDeleting(null)}
        title={t("aiTraining.deleteManyTitle")}
        description={t("aiTraining.deleteManyDesc", { count: bulkDeleting?.rows.length ?? 0 })}
        confirmText={t("common.delete")}
        onConfirm={handleBulkDelete}
      />
    </>
  );
}
