"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Crop, Image as ImageIcon, Save, WandSparkles } from "lucide-react";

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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ticketSchema, type TicketInput } from "@/lib/validations/ticket";
import { useI18n } from "@/i18n/client";
import { DEFAULT_LAK_MULTIPLIER, parseTicket } from "@/lottery/parser";
import type { ReadRuleSpec } from "@/lottery/read-rules";
import { groupParseOptions, type GroupReadSettings } from "@/lottery/group-read";
import { hasBlockingIssues, isTicketMessage } from "@/lottery/ticket";
import {
  canRereadImage,
  ocrStatusText,
  ticketImageUrl,
  type CustomerOption,
  type DrawOption,
  type TicketRow,
} from "../types";
import { countFilledLines, NumberedTextarea } from "./numbered-textarea";
import { TicketPreview } from "./ticket-preview";

/**
 * ฟอร์มล้วน ๆ — ไม่เรียก server action เอง
 * ส่งค่ากลับให้ view ผ่าน onSubmit เพื่อให้ view เป็นคนทำ optimistic update
 *
 * วางข้อความจากแชตลงช่องเดียว ระบบแยกเลข/ยอดให้ดูสด ๆ ด้วยตัวแยกชุดเดียวกับ server
 * โพยจากรูป: แสดงรูปคู่กับข้อความที่ OCR แปลงได้ ให้คนเทียบแล้วแก้ก่อนบันทึก
 */
type TicketDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ticket: TicketRow | null;
  draws: DrawOption[];
  customers: CustomerOption[];
  /** เงื่อนไขอ่านโพยของแม่หวย — ตัวอย่างสดอ่านเหมือนที่ server บันทึก */
  rules: ReadRuleSpec[];
  /** ตั้งค่าการอ่านของกลุ่ม WhatsApp (ตาม groupId) — โพยจากกลุ่มอ่านตัวอย่างด้วยตั้งค่าของกลุ่มนั้น */
  groupReads: Record<string, GroupReadSettings>;
  /** งวดที่กำลังกรองอยู่ในตาราง — ใช้เป็นค่าตั้งต้นของโพยใหม่ */
  defaultDrawId: string | null;
  onSubmit: (values: TicketInput) => void;
  /** เปิดหน้าแก้รูป (ครอป / ยางลบ) ของโพยนี้ — แสดงปุ่มเฉพาะโพยที่สั่งอ่านรูปใหม่ได้ */
  onEditImage: (ticket: TicketRow) => void;
};

/** Radix Select ไม่รับค่าว่าง จึงใช้ค่านี้แทน "ไม่ระบุลูกค้า" */
const NONE = "none";

const sameValues = (a: TicketInput, b: TicketInput) =>
  a.drawId === b.drawId &&
  a.customerId === b.customerId &&
  a.text === b.text &&
  a.note === b.note &&
  a.force === b.force;

export function TicketDialog({
  open,
  onOpenChange,
  ticket,
  draws,
  customers,
  rules,
  groupReads,
  defaultDrawId,
  onSubmit,
  onEditImage,
}: TicketDialogProps) {
  const { t } = useI18n();
  const isEdit = !!ticket;
  const hasImage = !!ticket?.ocrStatus;

  // โพยลงได้เฉพาะงวดที่เปิดรับ — ตอนแก้ไขต้องเห็นงวดเดิมของโพยด้วยแม้จะปิดไปแล้ว
  const drawOptions = React.useMemo(
    () => draws.filter((draw) => draw.status === "OPEN" || draw.id === ticket?.drawId),
    [draws, ticket],
  );

  const form = useForm<TicketInput>({
    resolver: zodResolver(ticketSchema),
    defaultValues: { drawId: "", customerId: "", text: "", note: "", force: false },
  });

  // ค่าที่ฟอร์มถูกเติมครั้งล่าสุด — ใช้ดูว่าคนพิมพ์/แก้อะไรไปแล้วหรือยัง
  const filled = React.useRef<{ key: string; values: TicketInput } | null>(null);

  // sync ค่าเมื่อเปิด dialog (เพิ่มใหม่ = ล้างฟอร์ม, แก้ไข = เติมค่าเดิม)
  // หน้าโพย refresh เองระหว่างรออ่านรูป — โพยเดิมได้ข้อมูลใหม่ (รูปอ่านเสร็จ) ก็เติมใหม่ เว้นแต่คนแก้ฟอร์มไปแล้ว
  React.useEffect(() => {
    if (!open) {
      filled.current = null;
      return;
    }
    const key = ticket?.id ?? "";
    if (filled.current?.key === key && !sameValues(form.getValues(), filled.current.values)) return;

    const openDraws = draws.filter((draw) => draw.status === "OPEN");
    const values: TicketInput = ticket
      ? {
          drawId: ticket.drawId,
          customerId: ticket.customerId ?? "",
          text: ticket.rawText,
          note: ticket.note ?? "",
          force: false,
        }
      : {
          drawId: (openDraws.find((draw) => draw.id === defaultDrawId) ?? openDraws[0])?.id ?? "",
          customerId: "",
          text: "",
          note: "",
          force: false,
        };
    form.reset(values);
    filled.current = { key, values };
  }, [open, ticket, draws, defaultDrawId, form]);

  const [text, customerId, drawId, force] = form.watch(["text", "customerId", "drawId", "force"]);
  const lakMultiplier =
    customers.find((customer) => customer.id === customerId)?.lakMultiplier ?? DEFAULT_LAK_MULTIPLIER;
  const groupRead = ticket?.groupId ? groupReads[ticket.groupId] : undefined;
  const selectedDraw = draws.find((draw) => draw.id === drawId);
  const parsed = React.useMemo(
    () => parseTicket(text, { lakMultiplier, rules, ...groupParseOptions(groupRead), drawDate: selectedDraw?.drawDate }),
    [text, lakMultiplier, rules, groupRead, selectedDraw?.drawDate],
  );

  const drawOpen = selectedDraw?.status === "OPEN";
  const hasIssues = hasBlockingIssues(parsed, !hasImage);
  const canForce = hasIssues && parsed.bets.length > 0;
  const canSave = drawOpen && isTicketMessage(parsed);

  // zod ตรวจฝั่ง client แล้วค่อยส่งต่อ — server ตรวจซ้ำอีกชั้นเสมอ
  function handleValid(values: TicketInput) {
    onSubmit({ ...values, force: values.force && canForce });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`scroll-area max-h-[calc(100dvh-2rem)] overflow-y-auto ${hasImage ? "sm:max-w-5xl" : "sm:max-w-2xl"}`}
      >
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-baseline gap-x-2">
            {isEdit ? t("tickets.editTitle") : t("tickets.addTitle")}
            {ticket?.billNo != null ? (
              <span className="text-sm font-medium text-muted-foreground tabular-nums">
                {t("tickets.billNoOf", { no: ticket.billNo, draw: ticket.drawName })}
              </span>
            ) : null}
          </DialogTitle>
          <DialogDescription>{t("tickets.dialogDesc")}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(handleValid)} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="drawId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("tickets.draw")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t("tickets.drawPlaceholder")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {drawOptions.map((draw) => (
                          <SelectItem key={draw.id} value={draw.id}>
                            {draw.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage>
                      {drawOptions.length === 0
                        ? t("tickets.noOpenDraw")
                        : drawId && !drawOpen
                          ? t("tickets.drawNotOpen")
                          : null}
                    </FormMessage>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="customerId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("tickets.customer")}</FormLabel>
                    <Select
                      value={field.value || NONE}
                      onValueChange={(value) => field.onChange(value === NONE ? "" : value)}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value={NONE}>{t("tickets.noCustomer")}</SelectItem>
                        {customers.map((customer) => (
                          <SelectItem key={customer.id} value={customer.id}>
                            {customer.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className={hasImage ? "grid gap-4 lg:grid-cols-2 lg:items-start" : "contents"}>
              {ticket?.ocrStatus ? (
                <TicketImage
                  key={ticket.id}
                  ticket={ticket}
                  status={ticket.ocrStatus}
                  onEdit={canRereadImage(ticket) ? () => onEditImage(ticket) : null}
                />
              ) : null}
              <div className="grid gap-4">
                <FormField
                  control={form.control}
                  name="text"
                  render={({ field }) => (
                    <FormItem>
                      <div className="flex items-baseline justify-between gap-2">
                        <FormLabel>{t("tickets.text")}</FormLabel>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {t("tickets.lineCount", { count: countFilledLines(text) })}
                        </span>
                      </div>
                      <FormControl>
                        <NumberedTextarea
                          rows={hasImage ? 14 : 7}
                          placeholder={t(
                            ticket?.ocrStatus === "PENDING" ? "tickets.textPlaceholderOcr" : "tickets.textPlaceholder",
                          )}
                          className="tabular-nums"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {text.trim() ? (
                  isTicketMessage(parsed) ? (
                    <TicketPreview parsed={parsed} />
                  ) : (
                    <p className="text-sm font-medium text-destructive">{t("tickets.noBets")}</p>
                  )
                ) : null}
              </div>
            </div>

            {canForce ? (
              <FormField
                control={form.control}
                name="force"
                render={({ field }) => (
                  <FormItem>
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        className="mt-0.5"
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                      <span>{t("tickets.force")}</span>
                    </label>
                  </FormItem>
                )}
              />
            ) : null}
            {hasIssues && !(force && canForce) ? (
              <p className="-mt-2 text-xs text-muted-foreground">{t("tickets.willReview")}</p>
            ) : null}

            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("tickets.note")}</FormLabel>
                  <FormControl>
                    <Input placeholder={t("tickets.notePlaceholder")} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={!canSave}>
                <Save /> {isEdit ? t("common.saveEdit") : t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * รูปโพยที่ลูกค้าส่งมา — กดเปิดขนาดเต็มในแท็บใหม่ · ปุ่มแก้รูป (ครอป / ยางลบ) แล้วอ่านใหม่
 */
function TicketImage({
  ticket,
  status,
  onEdit,
}: {
  ticket: TicketRow;
  status: NonNullable<TicketRow["ocrStatus"]>;
  /** null = แก้รูปไม่ได้ (นับยอดแล้ว / อยู่ในคิวอ่าน) */
  onEdit: (() => void) | null;
}) {
  const { t } = useI18n();
  /** ดูรูปแบบตัวอักษรเข้ม/หนาขึ้น — ปกติแสดงไฟล์ตามที่เก็บไว้ (รูปที่ได้รับ หรือรูปที่คนแก้) ซึ่ง AI อ่านรูปเดียวกันนี้ */
  const [showBold, setShowBold] = React.useState(false);
  const src = ticketImageUrl(ticket.id, { editedAt: ticket.imageEditedAt, bold: showBold });

  return (
    <div className="grid gap-2">
      <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element -- route ภายในที่ตรวจสิทธิ์เอง ไม่ต้องผ่าน next/image */}
        <img src={src} alt={t("tickets.imageAlt")} className="max-h-[45dvh] w-full object-contain sm:max-h-[60dvh]" />
      </a>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className={`text-xs ${status === "FAILED" ? "font-medium text-destructive" : "text-muted-foreground"}`}>
          {status !== "FAILED" && ticket.ocrReader ? (
            <span className="block font-medium">{ocrStatusText({ ocrStatus: status, ocrReader: ticket.ocrReader }, t)}</span>
          ) : null}
          {t(`tickets.imageHint${status}`)}
          {ticket.imageEditedAt ? ` · ${t("tickets.imageEdited")}` : ""}
          {showBold ? <span className="block font-medium">{t("tickets.viewingBold")}</span> : null}
        </p>
        {/* มือถือ: ปุ่มรูปเรียงแถวเดียวกันแบ่งความกว้างเท่ากัน */}
        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-w-0 flex-1 sm:flex-none"
            aria-pressed={showBold}
            onClick={() => setShowBold((current) => !current)}
          >
            {showBold ? <ImageIcon /> : <WandSparkles />}
            {t(showBold ? "tickets.viewOriginal" : "tickets.viewBold")}
          </Button>
          {onEdit ? (
            <Button type="button" variant="outline" size="sm" className="min-w-0 flex-1 sm:flex-none" onClick={onEdit}>
              <Crop /> {t("tickets.editImage")}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
