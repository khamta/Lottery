import { describe, expect, test } from "bun:test";

import { defaultTicketDrawId, readTicketFilters } from "@/app/(dashboard)/tickets/filters";

describe("ตัวกรองงวดของหน้าโพย (?draw=)", () => {
  const mixed = [
    { id: "d-closed-new", status: "CLOSED" as const },
    { id: "d-open", status: "OPEN" as const },
    { id: "d-settled", status: "SETTLED" as const },
  ];
  const closedOnly = [
    { id: "d-latest", status: "CLOSED" as const },
    { id: "d-older", status: "SETTLED" as const },
  ];

  test("ไม่ระบุงวด → งวดที่เปิดรับล่าสุด · ไม่มีงวดเปิด = งวดล่าสุด · ไม่มีงวดเลย = null", () => {
    expect(defaultTicketDrawId(mixed)).toBe("d-open");
    expect(defaultTicketDrawId(closedOnly)).toBe("d-latest");
    expect(defaultTicketDrawId([])).toBeNull();
    expect(readTicketFilters({}, mixed).drawId).toBe("d-open");
    expect(readTicketFilters({}, closedOnly).drawId).toBe("d-latest");
    expect(readTicketFilters({}, []).drawId).toBeNull();
  });

  test("ผู้ใช้เลือกงวดเอง → ใช้ตามที่เลือก", () => {
    expect(readTicketFilters({ draw: "d-settled" }, mixed).drawId).toBe("d-settled");
    expect(readTicketFilters({ draw: "d-older" }, closedOnly).drawId).toBe("d-older");
  });

  test("ไม่มีตัวกรองทุกงวด (draw=all) หรือรหัสงวดใช้ไม่ได้ → กลับไปงวดล่าสุด", () => {
    expect(readTicketFilters({ draw: "all" }, mixed).drawId).toBe("d-open");
    expect(readTicketFilters({ draw: "all" }, closedOnly).drawId).toBe("d-latest");
    expect(readTicketFilters({ draw: "deleted-draw" }, closedOnly).drawId).toBe("d-latest");
  });
});
