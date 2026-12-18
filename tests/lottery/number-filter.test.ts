import { describe, expect, test } from "bun:test";

import {
  combineTicketWhere,
  matchesReportNumber,
  parseReportNumber,
  reportNumberTicketWhere,
} from "@/app/(dashboard)/reports/filters";
import { parseNumberQuery, readTicketFilters, ticketWhere } from "@/app/(dashboard)/tickets/filters";

describe("ค้นตามเลขที่แทงในหน้าโพย (?number= และ ?q=)", () => {
  test("เลข 2–3 หลัก (คงศูนย์นำหน้า) = ค้นได้ · ค่าอื่น = ไม่กรอง", () => {
    expect(parseNumberQuery("05")).toBe("05");
    expect(parseNumberQuery(" 243 ")).toBe("243");
    expect(parseNumberQuery("00")).toBe("00");
    for (const value of [undefined, "", "5", "1234", "abc", "05a", "-12"]) {
      expect(parseNumberQuery(value)).toBeNull();
    }
  });

  test("อ่าน ?number= จาก URL", () => {
    const draws = [{ id: "d1", status: "OPEN" as const }];
    expect(readTicketFilters({ number: "05" }, draws).number).toBe("05");
    expect(readTicketFilters({ number: "5" }, draws).number).toBeNull();
    expect(readTicketFilters({}, draws).number).toBeNull();
  });

  test("where ของ ?number= ตรงเลขและจำนวนหลักในตาราง bets", () => {
    const base = { drawId: "d1", status: null, oddLak: false };
    expect(ticketWhere("dealer-1", { ...base, number: "05" }, "")).toEqual({
      AND: [
        { draw: { dealerId: "dealer-1" } },
        { drawId: "d1" },
        { bets: { some: { number: "05", digits: 2 } } },
      ],
    });
    expect(ticketWhere("dealer-1", { ...base, number: "243" }, "")).toEqual({
      AND: [
        { draw: { dealerId: "dealer-1" } },
        { drawId: "d1" },
        { bets: { some: { number: "243", digits: 3 } } },
      ],
    });
  });

  test("ช่องค้นหาหลัก (?q=) เมื่อพิมพ์เลข 2–3 หลัก จะค้นในตาราง bets ด้วย", () => {
    const base = { drawId: "d1", status: null, oddLak: false };
    const where = ticketWhere("dealer-1", base, "32");
    expect(where).toEqual({
      AND: [
        { draw: { dealerId: "dealer-1" } },
        { drawId: "d1" },
        {
          OR: [
            { bets: { some: { number: "32", digits: 2 } } },
            { rawText: { contains: "32", mode: "insensitive" } },
            { note: { contains: "32", mode: "insensitive" } },
            { senderName: { contains: "32", mode: "insensitive" } },
            { customer: { name: { contains: "32", mode: "insensitive" } } },
          ],
        },
      ],
    });
  });
});

describe("ค้นตามเลขที่แทงในหน้ารายงาน (?number=)", () => {
  test("รับตัวเลข 1–3 หลัก (คงศูนย์นำหน้า) · ค่าอื่น = ว่าง", () => {
    expect(parseReportNumber("5")).toBe("5");
    expect(parseReportNumber("05")).toBe("05");
    expect(parseReportNumber(" 243 ")).toBe("243");
    for (const value of [undefined, "", "1234", "abc", "05a"]) {
      expect(parseReportNumber(value)).toBe("");
    }
  });

  test("matchesReportNumber กรองเลข 2 และ 3 ตัวได้ตรงตามคำค้น", () => {
    expect(matchesReportNumber("05", "")).toBe(true);
    expect(matchesReportNumber("05", "5")).toBe(true);
    expect(matchesReportNumber("05", "05")).toBe(true);
    expect(matchesReportNumber("50", "05")).toBe(false);
    expect(matchesReportNumber("243", "43")).toBe(true);
    expect(matchesReportNumber("243", "243")).toBe(true);
    expect(matchesReportNumber("43", "243")).toBe(false);
  });

  test("reportNumberTicketWhere และ combineTicketWhere", () => {
    expect(reportNumberTicketWhere("")).toBeUndefined();
    expect(reportNumberTicketWhere("5")).toEqual({ bets: { some: { number: { contains: "5" } } } });
    expect(reportNumberTicketWhere("05")).toEqual({ bets: { some: { number: "05", digits: 2 } } });
    expect(reportNumberTicketWhere("243")).toEqual({ bets: { some: { number: "243", digits: 3 } } });

    const group = { groupId: "g1" };
    const num = reportNumberTicketWhere("05")!;
    expect(combineTicketWhere(undefined, undefined)).toBeUndefined();
    expect(combineTicketWhere(group, undefined)).toEqual(group);
    expect(combineTicketWhere(undefined, num)).toEqual(num);
    expect(combineTicketWhere(group, num)).toEqual({ AND: [group, num] });
  });
});
