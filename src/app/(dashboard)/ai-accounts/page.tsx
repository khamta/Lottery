import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { buildOrderBy, paginate, parseListParams } from "@/lib/query";
import { PageHeader } from "@/components/shared/page-header";
import { getTranslations } from "@/i18n/server";
import { ACCOUNT_DISABLED_PATH, findAccess } from "@/lottery/access";
import { maskApiKey } from "@/lottery/ai-models";
import type { PageProps } from "@/types";
import { AiAccountsView } from "./_components/ai-accounts-view";
import { AI_ACCOUNT_SORTABLE, type AiAccountRow } from "./types";

export const metadata: Metadata = { title: "AI Accounts" };

/** บัญชี AI / API key ทั้งหมด — เฉพาะผู้ดูแลระบบ */
export default async function AiAccountsPage({ searchParams }: PageProps) {
  const { t } = await getTranslations();
  const user = await requireUser();
  const access = await findAccess(user.id);
  if (!access) redirect(ACCOUNT_DISABLED_PATH);
  if (!access.isAdmin) redirect("/dashboard");

  const params = parseListParams(await searchParams, {
    sortable: AI_ACCOUNT_SORTABLE,
    defaultSort: "priority",
    defaultOrder: "asc",
  });

  const where = params.q
    ? {
        OR: [{ name: { contains: params.q, mode: "insensitive" as const } }],
      }
    : undefined;

  const page = await paginate<
    AiAccountRow,
    {
      id: string;
      name: string;
      provider: AiAccountRow["provider"];
      apiKey: string;
      host: string | null;
      priority: number;
      enabled: boolean;
      pausedUntil: Date | null;
      lastError: string | null;
      updatedAt: Date;
      _count: { mainDealers: number; strongDealers: number };
    }
  >(prisma.aiAccount, {
    params,
    where,
    orderBy: buildOrderBy(params) ?? [{ priority: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      provider: true,
      apiKey: true,
      host: true,
      priority: true,
      enabled: true,
      pausedUntil: true,
      lastError: true,
      updatedAt: true,
      _count: { select: { mainDealers: true, strongDealers: true } },
    },
    map: ({ apiKey, pausedUntil, updatedAt, _count, ...row }) => ({
      ...row,
      maskedKey: maskApiKey(apiKey),
      pausedUntil: pausedUntil?.toISOString() ?? null,
      dealerCount: _count.mainDealers + _count.strongDealers,
      updatedAt: updatedAt.toISOString(),
    }),
  });

  return (
    <>
      <PageHeader title={t("aiAccounts.title")} description={t("aiAccounts.subtitle")} />
      <AiAccountsView page={page} />
    </>
  );
}
