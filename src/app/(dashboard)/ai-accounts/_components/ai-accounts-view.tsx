"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable } from "@/components/shared/data-table";
import { useOptimisticList } from "@/hooks/use-optimistic-list";
import { useI18n } from "@/i18n/client";
import type { AiAccountFormInput } from "@/lib/validations/ai-account";
import { maskApiKey } from "@/lottery/ai-models";
import type { Paginated } from "@/types";
import {
  createAiAccount,
  deleteAiAccount,
  resetAiAccountStatus,
  toggleAiAccount,
  updateAiAccount,
} from "../actions";
import type { AiAccountRow } from "../types";
import { AiAccountDialog } from "./ai-account-dialog";
import { getAiAccountColumns } from "./columns";

export function AiAccountsView({ page }: { page: Paginated<AiAccountRow> }) {
  const { t, intl } = useI18n();
  const { rows, isPending, mutate, tempId } = useOptimisticList(page.rows);

  const [editing, setEditing] = React.useState<AiAccountRow | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<AiAccountRow | null>(null);

  const columns = React.useMemo(
    () =>
      getAiAccountColumns({
        t,
        intl,
        onEdit: (row) => {
          setEditing(row);
          setFormOpen(true);
        },
        onDelete: (row) => setDeleting(row),
        onToggle: (row) =>
          mutate({
            patch: { type: "update", item: { ...row, enabled: !row.enabled } },
            action: () => toggleAiAccount({ id: row.id, enabled: !row.enabled }),
          }),
        onReset: (row) =>
          mutate({
            patch: { type: "update", item: { ...row, pausedUntil: null, lastError: null } },
            action: () => resetAiAccountStatus({ id: row.id }),
          }),
      }),
    [t, intl, mutate],
  );

  function handleSave(values: AiAccountFormInput) {
    const shared = {
      name: values.name,
      provider: values.provider,
      host: values.provider === "OLLAMA" && values.host ? values.host : null,
      priority: Number(values.priority),
      enabled: values.enabled,
      updatedAt: new Date().toISOString(),
    };

    if (editing) {
      mutate({
        patch: {
          type: "update",
          item: {
            ...editing,
            ...shared,
            maskedKey: values.apiKey ? maskApiKey(values.apiKey) : editing.maskedKey,
            ...(values.apiKey || values.provider !== editing.provider ? { pausedUntil: null, lastError: null } : {}),
          },
        },
        action: () => updateAiAccount({ ...values, id: editing.id }),
      });
    } else {
      mutate({
        patch: {
          type: "create",
          item: {
            id: tempId(),
            ...shared,
            maskedKey: maskApiKey(values.apiKey),
            pausedUntil: null,
            lastError: null,
            dealerCount: 0,
          },
        },
        action: () => createAiAccount(values),
      });
    }

    setFormOpen(false);
  }

  function handleDelete(row: AiAccountRow) {
    mutate({
      patch: { type: "delete", id: row.id },
      action: () => deleteAiAccount({ id: row.id }),
    });
    setDeleting(null);
  }

  return (
    <>
      <DataTable
        columns={columns}
        page={{ ...page, rows }}
        pending={isPending}
        searchPlaceholderKey="aiAccounts.search"
        emptyTitleKey="aiAccounts.empty"
        emptyDescriptionKey="aiAccounts.emptyDesc"
        toolbar={
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus /> {t("aiAccounts.add")}
          </Button>
        }
      />

      <AiAccountDialog open={formOpen} onOpenChange={setFormOpen} account={editing} onSubmit={handleSave} />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("aiAccounts.deleteTitle")}
        description={t("aiAccounts.deleteDesc", { name: deleting?.name ?? "" })}
        confirmText={t("aiAccounts.deleteConfirm")}
        onConfirm={() => {
          if (deleting) handleDelete(deleting);
        }}
      />
    </>
  );
}
