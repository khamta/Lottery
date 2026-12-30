"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Save } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { dealerSchema, type DealerInput } from "@/lib/validations/dealer";
import { useI18n } from "@/i18n/client";
import {
  AI_PROVIDER_LABELS,
  AI_PROVIDERS,
  OCR_ACCOUNT_AUTO,
  OCR_MODEL_AUTO,
  OCR_MODELS,
  OCR_REREAD_NONE,
  ocrModelLabel,
  providerOf,
  type AiAccountOption,
  type AiProvider,
  type OcrModels,
} from "@/lottery/ai-models";
import type { OllamaAccess } from "@/lottery/ollama";
import type { DealerRow } from "../types";

/** ฟอร์มล้วน ๆ — ไม่เรียก server action เอง ส่งค่ากลับให้ view ผ่าน onSubmit */
type DealerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dealer: DealerRow | null;
  /** รุ่นที่โหมดอัตโนมัติใช้ — แสดงในตัวเลือก "อัตโนมัติ" */
  ocrDefaults: OcrModels;
  /** รุ่นของ Ollama Cloud ที่อ่านรูปได้ (ดึงสดที่ server · ดู listOllamaVisionModels) */
  ollamaModels: string[];
  /** รุ่น Ollama ไหนใช้ได้กับแผนของ key ตอนนี้ (ไม่มี = ยังไม่รู้) */
  ollamaAccess: Record<string, OllamaAccess>;
  /** บัญชี AI ทั้งหมด (เรียงตาม priority) — ไม่ส่งหรือว่าง = ไม่แสดงช่องเลือกบัญชี */
  aiAccounts?: AiAccountOption[];
  onSubmit: (values: DealerInput) => void;
};

const emptyValues: DealerInput = {
  name: "",
  note: "",
  ocrModel: OCR_MODEL_AUTO,
  ocrAccountId: OCR_ACCOUNT_AUTO,
  ocrStrongModel: OCR_REREAD_NONE,
  ocrStrongAccountId: OCR_ACCOUNT_AUTO,
};

const CLAUDE_MODELS = OCR_MODELS.filter((model) => model.provider === "claude").map((model) => model.id);

/**
 * รายการรุ่นยาวเกินจอ — จำกัดความสูงให้เลื่อนได้ (SelectContent ของ template ใช้ max-h-[--var] ซึ่ง Tailwind v4 ไม่รู้จัก
 * จึงไม่มีความสูงสูงสุด · แก้ไฟล์ core ไม่ได้ ใส่ที่นี่แทน)
 */
const MODEL_MENU = "max-h-[min(22rem,var(--radix-select-content-available-height))]";

/** ป้ายบอกว่ารุ่น Ollama ใช้กับแผนตอนนี้ได้ไหม */
const accessBadge: Record<OllamaAccess, { key: string; variant: "success" | "warning" | "secondary" }> = {
  ok: { key: "dealers.ocrAccessOk", variant: "success" },
  credits: { key: "dealers.ocrAccessCredits", variant: "warning" },
  unavailable: { key: "dealers.ocrAccessUnavailable", variant: "secondary" },
};

/** รุ่นที่ให้เลือก แยกกลุ่มตามผู้ให้บริการ (Claude / Ollama Cloud) — ใช้ทั้งรุ่นหลักและรุ่นอ่านซ้ำ */
function ModelGroups({ models, access }: { models: Record<AiProvider, string[]>; access: Record<string, OllamaAccess> }) {
  const { t } = useI18n();
  return AI_PROVIDERS.map((provider) => (
    <SelectGroup key={provider}>
      <SelectLabel>{AI_PROVIDER_LABELS[provider]}</SelectLabel>
      {models[provider].map((id) => {
        const badge = provider === "ollama" && access[id] ? accessBadge[access[id]] : null;
        return (
          <SelectItem key={id} value={id}>
            {ocrModelLabel(id)}
            {badge && (
              <Badge variant={badge.variant} className="ms-2 align-middle">
                {t(badge.key)}
              </Badge>
            )}
          </SelectItem>
        );
      })}
    </SelectGroup>
  ));
}

function AccountOptions({ accounts }: { accounts: AiAccountOption[] }) {
  const { t } = useI18n();
  const now = Date.now();
  return (
    <>
      <SelectItem value={OCR_ACCOUNT_AUTO}>{t("dealers.ocrAccountAuto")}</SelectItem>
      {accounts.map((account) => {
        const paused = account.pausedUntil && new Date(account.pausedUntil).getTime() > now;
        return (
          <SelectItem key={account.id} value={account.id}>
            {account.name}
            {!account.enabled ? (
              <Badge variant="secondary" className="ms-2 align-middle">
                {t("dealers.ocrAccountDisabled")}
              </Badge>
            ) : paused ? (
              <Badge variant="destructive" className="ms-2 align-middle">
                {t("dealers.ocrAccountPaused")}
              </Badge>
            ) : null}
          </SelectItem>
        );
      })}
    </>
  );
}

export function DealerDialog({
  open,
  onOpenChange,
  dealer,
  ocrDefaults,
  ollamaModels,
  ollamaAccess,
  aiAccounts = [],
  onSubmit,
}: DealerDialogProps) {
  const { t } = useI18n();
  const isEdit = !!dealer;

  const form = useForm<DealerInput>({
    resolver: zodResolver(dealerSchema),
    defaultValues: emptyValues,
  });

  React.useEffect(() => {
    if (!open) return;
    form.reset(
      dealer
        ? {
            name: dealer.name,
            note: dealer.note ?? "",
            ocrModel: dealer.ocrModel,
            ocrAccountId: dealer.ocrAccountId ?? OCR_ACCOUNT_AUTO,
            ocrStrongModel: dealer.ocrStrongModel,
            ocrStrongAccountId: dealer.ocrStrongAccountId ?? OCR_ACCOUNT_AUTO,
          }
        : emptyValues,
    );
  }, [open, dealer, form]);

  const ocrModel = form.watch("ocrModel");
  const ocrAccountId = form.watch("ocrAccountId") ?? OCR_ACCOUNT_AUTO;
  const ocrStrongModel = form.watch("ocrStrongModel");
  const ocrStrongAccountId = form.watch("ocrStrongAccountId") ?? OCR_ACCOUNT_AUTO;

  const mainProvider = ocrModel !== OCR_MODEL_AUTO ? providerOf(ocrModel) : null;
  const strongProvider =
    ocrModel !== OCR_MODEL_AUTO && ocrStrongModel !== OCR_REREAD_NONE ? providerOf(ocrStrongModel) : null;

  const mainAccounts = React.useMemo(
    () => (mainProvider ? aiAccounts.filter((account) => account.provider === mainProvider) : []),
    [aiAccounts, mainProvider],
  );
  const strongAccounts = React.useMemo(
    () => (strongProvider ? aiAccounts.filter((account) => account.provider === strongProvider) : []),
    [aiAccounts, strongProvider],
  );

  // เปลี่ยนรุ่นไปอีกผู้ให้บริการ → ล้างบัญชีที่เลือกไว้ถ้าไม่ตรงผู้ให้บริการใหม่
  React.useEffect(() => {
    if (ocrAccountId !== OCR_ACCOUNT_AUTO && !mainAccounts.some((account) => account.id === ocrAccountId)) {
      form.setValue("ocrAccountId", OCR_ACCOUNT_AUTO);
    }
  }, [mainAccounts, ocrAccountId, form]);

  React.useEffect(() => {
    if (ocrStrongAccountId !== OCR_ACCOUNT_AUTO && !strongAccounts.some((account) => account.id === ocrStrongAccountId)) {
      form.setValue("ocrStrongAccountId", OCR_ACCOUNT_AUTO);
    }
  }, [strongAccounts, ocrStrongAccountId, form]);

  // รุ่นที่แม่หวยเลือกไว้แต่หายจากรายการของ Ollama (เลิกให้บริการ / ดึงรายการไม่ได้) — ยังแสดงให้เห็นว่าเลือกอะไรไว้
  const models = React.useMemo(() => {
    const saved = [dealer?.ocrModel, dealer?.ocrStrongModel].filter(
      (id): id is string => !!id && id !== OCR_MODEL_AUTO && id !== OCR_REREAD_NONE && providerOf(id) === "ollama",
    );
    return { claude: CLAUDE_MODELS, ollama: [...new Set([...ollamaModels, ...saved])] };
  }, [dealer, ollamaModels]);

  const hasAccountConfig =
    aiAccounts.length > 0 ||
    (dealer?.ocrAccountId != null && dealer.ocrAccountId !== OCR_ACCOUNT_AUTO) ||
    (dealer?.ocrStrongAccountId != null && dealer.ocrStrongAccountId !== OCR_ACCOUNT_AUTO);

  const handleSubmit = form.handleSubmit((values) => {
    if (!hasAccountConfig) {
      onSubmit({
        name: values.name,
        note: values.note,
        ocrModel: values.ocrModel,
        ocrStrongModel: values.ocrStrongModel,
      });
      return;
    }
    onSubmit(values);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? t("dealers.editTitle") : t("dealers.addTitle")}</DialogTitle>
          <DialogDescription>{t("dealers.dialogDesc")}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={handleSubmit} className="grid gap-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("dealers.name")}</FormLabel>
                  <FormControl>
                    <Input placeholder={t("dealers.namePlaceholder")} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("dealers.note")}</FormLabel>
                  <FormControl>
                    <Textarea rows={2} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="ocrModel"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("dealers.ocrModel")}</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent className={MODEL_MENU}>
                      <SelectItem value={OCR_MODEL_AUTO}>
                        {ocrDefaults.strongModel && ocrDefaults.strongModel !== ocrDefaults.model
                          ? t("dealers.ocrAuto", {
                              model: ocrModelLabel(ocrDefaults.model),
                              strong: ocrModelLabel(ocrDefaults.strongModel),
                            })
                          : t("dealers.ocrAutoSingle", { model: ocrModelLabel(ocrDefaults.model) })}
                      </SelectItem>
                      <ModelGroups models={models} access={ollamaAccess} />
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {t("dealers.ocrModelHint")}
                    {Object.keys(ollamaAccess).length > 0 && <> · {t("dealers.ocrAccessHint")}</>}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {ocrModel !== OCR_MODEL_AUTO && mainAccounts.length > 0 && (
              <FormField
                control={form.control}
                name="ocrAccountId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("dealers.ocrAccount")}</FormLabel>
                    <Select value={field.value ?? OCR_ACCOUNT_AUTO} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent className={MODEL_MENU}>
                        <AccountOptions accounts={mainAccounts} />
                      </SelectContent>
                    </Select>
                    <FormDescription>{t("dealers.ocrAccountHint")}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            {ocrModel !== OCR_MODEL_AUTO && (
              <FormField
                control={form.control}
                name="ocrStrongModel"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("dealers.ocrStrongModel")}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent className={MODEL_MENU}>
                        <SelectItem value={OCR_REREAD_NONE}>{t("dealers.ocrNoReread")}</SelectItem>
                        <ModelGroups models={models} access={ollamaAccess} />
                      </SelectContent>
                    </Select>
                    <FormDescription>{t("dealers.ocrStrongModelHint")}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            {ocrModel !== OCR_MODEL_AUTO && ocrStrongModel !== OCR_REREAD_NONE && strongAccounts.length > 0 && (
              <FormField
                control={form.control}
                name="ocrStrongAccountId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("dealers.ocrStrongAccount")}</FormLabel>
                    <Select value={field.value ?? OCR_ACCOUNT_AUTO} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent className={MODEL_MENU}>
                        <AccountOptions accounts={strongAccounts} />
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit">
                <Save /> {isEdit ? t("common.saveEdit") : t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
