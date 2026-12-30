"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/client";
import {
  aiAccountFormSchema,
  createAiAccountSchema,
  type AiAccountFormInput,
} from "@/lib/validations/ai-account";
import { AI_PROVIDER_LABELS, dbProviderToAi, type DbAiProvider } from "@/lottery/ai-models";
import type { AiAccountRow } from "../types";

type AiAccountDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: AiAccountRow | null;
  onSubmit: (values: AiAccountFormInput) => void;
};

const PROVIDERS: readonly DbAiProvider[] = ["CLAUDE", "OLLAMA"];

const emptyValues: AiAccountFormInput = {
  name: "",
  provider: "CLAUDE",
  apiKey: "",
  host: "",
  priority: 10,
  enabled: true,
};

export function AiAccountDialog({ open, onOpenChange, account, onSubmit }: AiAccountDialogProps) {
  const { t } = useI18n();
  const isEdit = !!account;

  const form = useForm<AiAccountFormInput>({
    resolver: zodResolver(isEdit ? aiAccountFormSchema : createAiAccountSchema),
    defaultValues: emptyValues,
  });

  React.useEffect(() => {
    if (!open) return;
    form.reset(
      account
        ? {
            name: account.name,
            provider: account.provider,
            apiKey: "",
            host: account.host ?? "",
            priority: account.priority,
            enabled: account.enabled,
          }
        : emptyValues,
    );
  }, [open, account, form]);

  const provider = form.watch("provider");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? t("aiAccounts.editTitle") : t("aiAccounts.addTitle")}</DialogTitle>
          <DialogDescription>{t("aiAccounts.dialogDesc")}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("aiAccounts.name")}</FormLabel>
                  <FormControl>
                    <Input placeholder={t("aiAccounts.namePlaceholder")} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="provider"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("aiAccounts.provider")}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {PROVIDERS.map((item) => (
                          <SelectItem key={item} value={item}>
                            {AI_PROVIDER_LABELS[dbProviderToAi(item)]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="priority"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("aiAccounts.priority")}</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min={0}
                        max={999}
                        value={field.value}
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="apiKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("aiAccounts.apiKey")}</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="off"
                      placeholder={isEdit ? t("aiAccounts.apiKeyKeepPlaceholder") : t("aiAccounts.apiKeyPlaceholder")}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>{t("aiAccounts.apiKeyHint")}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {provider === "OLLAMA" && (
              <FormField
                control={form.control}
                name="host"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("aiAccounts.host")}</FormLabel>
                    <FormControl>
                      <Input placeholder={t("aiAccounts.hostPlaceholder")} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="enabled"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center gap-2 space-y-0">
                  <FormControl>
                    <Checkbox checked={field.value} onCheckedChange={(checked) => field.onChange(Boolean(checked))} />
                  </FormControl>
                  <FormLabel className="cursor-pointer font-normal">{t("aiAccounts.enabled")}</FormLabel>
                </FormItem>
              )}
            />

            <p className="text-xs text-muted-foreground">{t("aiAccounts.priorityHint")}</p>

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
