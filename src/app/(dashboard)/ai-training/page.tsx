import type { Metadata } from "next";
import { CheckCircle2, Database, Sparkles, Wrench } from "lucide-react";

import { prisma } from "@/lib/prisma";
import { buildOrderBy, paginate, parseListParams } from "@/lib/query";
import { PageHeader } from "@/components/shared/page-header";
import { getTranslations } from "@/i18n/server";
import { DealerSwitcher } from "@/lottery/components/dealer-switcher";
import { NoDealer } from "@/lottery/components/no-dealer";
import { StatCards, type Stat } from "@/lottery/components/stat-card";
import { getDealerContext } from "@/lottery/dealer";
import { formatNumber } from "@/lottery/format";
import type { PageProps } from "@/types";
import { AiTrainingView } from "./_components/ai-training-view";
import { AI_TRAINING_SORTABLE, type AiTrainingRow, type AiTrainingStats } from "./types";

export const metadata: Metadata = { title: "AI Training" };

/** ชุดข้อมูลฝึก AI จากโพยที่คนตรวจแก้และยืนยันแล้ว — ใช้ทั้งสอน AI ทันทีใน Prompt และ Export ไป Fine-tune */
export default async function AiTrainingPage({ searchParams }: PageProps) {
  const { t, intl } = await getTranslations();
  const { dealers, current: dealer } = await getDealerContext();
  if (!dealer) {
    return <NoDealer title={t("aiTraining.title")} description={t("aiTraining.subtitle")} />;
  }

  const rawParams = await searchParams;
  const params = parseListParams(rawParams, {
    sortable: AI_TRAINING_SORTABLE,
    defaultSort: "updatedAt",
    defaultOrder: "desc",
  });

  const where = {
    dealerId: dealer.id,
    ...(params.q
      ? {
          OR: [
            { senderName: { contains: params.q, mode: "insensitive" as const } },
            { aiModel: { contains: params.q, mode: "insensitive" as const } },
            { groundTruth: { contains: params.q, mode: "insensitive" as const } },
            { note: { contains: params.q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [page, total, corrected, activeInPrompt, avgAgg] = await Promise.all([
    paginate<
      AiTrainingRow,
      {
        id: string;
        ticketId: string | null;
        senderName: string | null;
        aiModel: string | null;
        aiText: string;
        groundTruth: string;
        wasCorrected: boolean;
        accuracy: number;
        useInPrompt: boolean;
        note: string | null;
        updatedAt: Date;
      }
    >(prisma.aiTrainingSample, {
      params,
      where,
      orderBy: buildOrderBy(params) ?? { updatedAt: "desc" },
      select: {
        id: true,
        ticketId: true,
        senderName: true,
        aiModel: true,
        aiText: true,
        groundTruth: true,
        wasCorrected: true,
        accuracy: true,
        useInPrompt: true,
        note: true,
        updatedAt: true,
      },
      map: ({ updatedAt, ...row }) => ({
        ...row,
        updatedAt: updatedAt.toISOString(),
      }),
    }),
    prisma.aiTrainingSample.count({ where: { dealerId: dealer.id } }),
    prisma.aiTrainingSample.count({ where: { dealerId: dealer.id, wasCorrected: true } }),
    prisma.aiTrainingSample.count({ where: { dealerId: dealer.id, useInPrompt: true } }),
    prisma.aiTrainingSample.aggregate({ where: { dealerId: dealer.id }, _avg: { accuracy: true } }),
  ]);

  const stats: AiTrainingStats = {
    total,
    corrected,
    activeInPrompt,
    avgAccuracy: Math.round(avgAgg._avg.accuracy ?? 0),
  };

  const statItems: Stat[] = [
    {
      label: t("aiTraining.statTotal"),
      value: formatNumber(stats.total, intl),
      hint: t("aiTraining.statTotalHint"),
      icon: Database,
    },
    {
      label: t("aiTraining.statActive"),
      value: formatNumber(stats.activeInPrompt, intl),
      hint: t("aiTraining.statActiveHint"),
      icon: Sparkles,
    },
    {
      label: t("aiTraining.statCorrected"),
      value: formatNumber(stats.corrected, intl),
      hint: t("aiTraining.statCorrectedHint"),
      icon: Wrench,
    },
    {
      label: t("aiTraining.statAccuracy"),
      value: stats.total > 0 ? `${stats.avgAccuracy}%` : "-",
      hint: t("aiTraining.statAccuracyHint"),
      icon: CheckCircle2,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("aiTraining.title")}
        description={t("aiTraining.subtitle")}
        action={<DealerSwitcher dealers={dealers} currentId={dealer.id} />}
      />

      <StatCards stats={statItems} />

      <AiTrainingView page={page} totalSamples={stats.total} />
    </div>
  );
}
