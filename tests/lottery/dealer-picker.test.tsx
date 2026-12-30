import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { defaultLocale } from "@/i18n/config";
import { dictionaries } from "@/i18n/dictionaries";
import { translateWith } from "@/i18n/translate";
import type { DealerOption } from "@/lottery/dealer";

const i18n = {
  locale: defaultLocale,
  intl: "lo-LA",
  t: (key: string, params?: Record<string, string | number>) => translateWith(dictionaries[defaultLocale], key, params),
  setLocale: () => {},
};
mock.module("@/i18n/client", () => ({ useI18n: () => i18n }));

const { DealerPicker, dealerLabel, filterDealers } = await import("@/lottery/components/dealer-picker");

afterEach(cleanup);

const DEALERS: DealerOption[] = [
  { id: "d1", name: "test", ownerName: "Admin" },
  { id: "d2", name: "thip32%", ownerName: "lisa" },
  { id: "d3", name: "ເງິນ33%", ownerName: "lisa" },
  { id: "d4", name: "Bovee", ownerName: "Thip" },
  { id: "d5", name: "Ngern33,5", ownerName: "Thip" },
  { id: "d6", name: "ของฉัน", ownerName: null },
];

function openMenu() {
  const trigger = screen.getByRole("button", { name: i18n.t("dealers.current") });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  return trigger;
}

describe("filterDealers / dealerLabel", () => {
  test("dealerLabel ต่อท้ายชื่อเจ้าของเฉพาะเมื่อมี ownerName", () => {
    expect(dealerLabel(DEALERS[4]!)).toBe("Ngern33,5 · Thip");
    expect(dealerLabel(DEALERS[5]!)).toBe("ของฉัน");
  });

  test("คำค้นว่างคืนรายชื่อทั้งหมดตามลำดับเดิม", () => {
    expect(filterDealers(DEALERS, "   ").map((d) => d.id)).toEqual(DEALERS.map((d) => d.id));
  });

  test("ค้นหาได้ทั้งชื่อแม่หวย ชื่อเจ้าของ ภาษาลาว/ไทย ไม่สนตัวพิมพ์ใหญ่เล็ก และแยกหลายคำ", () => {
    expect(filterDealers(DEALERS, "ngern").map((d) => d.id)).toEqual(["d5"]);
    expect(filterDealers(DEALERS, "LISA").map((d) => d.id)).toEqual(["d2", "d3"]);
    expect(filterDealers(DEALERS, "bovee thip").map((d) => d.id)).toEqual(["d4"]);
    expect(filterDealers(DEALERS, "ເງິນ").map((d) => d.id)).toEqual(["d3"]);
    expect(filterDealers(DEALERS, "ไม่มีแน่นอน")).toEqual([]);
  });
});

describe("<DealerPicker /> (เลื่อนและค้นหาแม่หวยได้)", () => {
  test("แสดงชื่อแม่หวยปัจจุบันและรายการเลื่อนได้ พร้อมป้ายยังไม่ได้ดูของแม่หวยอื่น", () => {
    render(
      <DealerPicker
        dealers={DEALERS}
        value="d5"
        onChange={() => {}}
        unread={{ d1: 5, d2: 120, d5: 8 }}
        showIcon
        ariaLabel={i18n.t("dealers.current")}
      />,
    );

    const trigger = openMenu();
    expect(trigger.textContent).toContain("Ngern33,5 · Thip");

    const listbox = screen.getByRole("listbox", { name: i18n.t("dealers.current") });
    expect(listbox.className).toContain("overflow-y-auto");
    expect(screen.getAllByRole("option")).toHaveLength(DEALERS.length);

    // แม่หวยที่เลือกอยู่ (d5) ไม่แสดงป้ายตัวเลข · เกิน 99 แสดง 99+
    expect(screen.getByText("5")).toBeDefined();
    expect(screen.getByText("99+")).toBeDefined();
    expect(screen.queryByText("8")).toBeNull();
  });

  test("พิมพ์ค้นหากรองรายการได้ และแสดงข้อความเมื่อไม่พบ พร้อมปุ่มล้างคำค้น", () => {
    render(
      <DealerPicker
        dealers={DEALERS}
        value="d5"
        onChange={() => {}}
        ariaLabel={i18n.t("dealers.current")}
      />,
    );

    openMenu();
    const input = screen.getByPlaceholderText(i18n.t("dealers.search"));

    fireEvent.change(input, { target: { value: "lisa" } });
    expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual(["thip32% · lisa", "ເງິນ33% · lisa"]);

    fireEvent.change(input, { target: { value: "zzz-not-found" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(i18n.t("dealers.searchEmpty"))).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: i18n.t("table.clearSearch") }));
    expect(screen.getAllByRole("option")).toHaveLength(DEALERS.length);
  });

  test("เลือกด้วยคลิกและคีย์บอร์ด (ArrowDown + Enter) ส่งค่าที่เลือกและไม่ยิงซ้ำเมื่อเลือกตัวเดิม", () => {
    const onChange = mock((_id: string | null) => {});
    render(
      <DealerPicker
        dealers={DEALERS}
        value="d5"
        onChange={onChange}
        ariaLabel={i18n.t("dealers.current")}
      />,
    );

    // กดเลือกตัวเดิม → ไม่เรียก onChange
    openMenu();
    fireEvent.click(screen.getByRole("option", { name: /Ngern33,5/ }));
    expect(onChange).toHaveBeenCalledTimes(0);

    // ค้นหาแล้วใช้ลูกศรลง + Enter เลือกตัวที่ 2
    openMenu();
    const input = screen.getByPlaceholderText(i18n.t("dealers.search"));
    fireEvent.change(input, { target: { value: "lisa" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe("d3");
  });

  test("รองรับ noneLabel (สำหรับหน้ากลุ่ม WhatsApp) และเลือกกลับเป็น null ได้", () => {
    const onChange = mock((_id: string | null) => {});
    const noneLabel = i18n.t("whatsapp.notReading");
    render(
      <DealerPicker
        dealers={DEALERS}
        value="d1"
        noneLabel={noneLabel}
        onChange={onChange}
        ariaLabel={i18n.t("dealers.current")}
      />,
    );

    openMenu();
    fireEvent.click(screen.getByRole("option", { name: noneLabel }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBeNull();
  });
});
