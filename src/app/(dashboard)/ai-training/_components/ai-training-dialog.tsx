"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/client";
import { updateTrainingSampleSchema, type UpdateTrainingSampleInput } from "@/lib/validations/ai-training";
import { ocrModelLabel } from "@/lottery/ai-models";
import type { AiTrainingRow } from "../types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sample: AiTrainingRow | null;
  onSubmit: (values: UpdateTrainingSampleInput) => void;
};

export function AiTrainingDialog({ open, onOpenChange, sample, onSubmit }: Props) {
  const { t } = useI18n();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<UpdateTrainingSampleInput>({
    resolver: zodResolver(updateTrainingSampleSchema),
    defaultValues: {
      id: "",
      groundTruth: "",
      note: "",
      useInPrompt: true,
    },
  });

  React.useEffect(() => {
    if (!open || !sample) return;
    reset({
      id: sample.id,
      groundTruth: sample.groundTruth,
      note: sample.note ?? "",
      useInPrompt: sample.useInPrompt,
    });
  }, [open, sample, reset]);

  if (!sample) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("aiTraining.editTitle")}</DialogTitle>
          <DialogDescription>{t("aiTraining.dialogDesc")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <input type="hidden" {...register("id")} />

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>{t("aiTraining.slip")}</Label>
                <div className="flex items-center gap-1.5">
                  {sample.aiModel ? <Badge variant="outline">{ocrModelLabel(sample.aiModel)}</Badge> : null}
                  <Badge variant={sample.wasCorrected ? "warning" : "success"}>{sample.accuracy}%</Badge>
                </div>
              </div>
              <div className="overflow-hidden rounded-lg border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/ai-training/image/${sample.id}`}
                  alt={sample.senderName || t("aiTraining.slip")}
                  className="max-h-96 w-full object-contain"
                />
              </div>
              {sample.aiText ? (
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t("aiTraining.aiReadBefore")}</Label>
                  <pre className="max-h-36 overflow-auto rounded-md border bg-muted/50 p-2 font-mono text-xs whitespace-pre-wrap">
                    {sample.aiText}
                  </pre>
                </div>
              ) : null}
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="training-ground-truth">{t("aiTraining.groundTruth")}</Label>
                <Textarea
                  id="training-ground-truth"
                  rows={12}
                  className="font-mono text-sm"
                  {...register("groundTruth")}
                />
                {errors.groundTruth?.message ? (
                  <p className="text-xs text-destructive">{t(errors.groundTruth.message)}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="training-note">{t("aiTraining.note")}</Label>
                <Input
                  id="training-note"
                  placeholder={t("aiTraining.notePlaceholder")}
                  {...register("note")}
                />
                <p className="text-xs text-muted-foreground">{t("aiTraining.noteHint")}</p>
                {errors.note?.message ? (
                  <p className="text-xs text-destructive">{t(errors.note.message)}</p>
                ) : null}
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" {...register("useInPrompt")} />
                <span>{t("aiTraining.useInPromptLabel")}</span>
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit">{t("common.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
