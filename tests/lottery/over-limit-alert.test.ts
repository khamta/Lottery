import { describe, expect, test } from "bun:test";

import {
  buildAckMap,
  findUnacknowledgedAlerts,
  overLimitKey,
  pruneAckMap,
  type DrawOverLimitAlert,
} from "@/lottery/over-limit-alert";

const sampleDraw = (excess: number, number = "05"): DrawOverLimitAlert => ({
  drawId: "draw-1",
  drawName: "ลาว 18/12",
  items: [
    {
      number,
      digits: 2,
      position: "TOP",
      currency: "LAK",
      amount: 100_000 + excess,
      limit: 100_000,
      excess,
    },
  ],
});

describe("ป๊อปอัพเตือนเลขเกินเพดานอั้น (over-limit-alert)", () => {
  test("ยังไม่เคยรับทราบ → เด้งเตือนทุกรายการ", () => {
    const draws = [sampleDraw(50_000)];
    expect(findUnacknowledgedAlerts(draws, {})).toEqual(draws);
  });

  test("รับทราบแล้วและยอดเกินเท่าเดิมหรือลดลง → ไม่เด้งซ้ำ", () => {
    const draws = [sampleDraw(50_000)];
    const ack = buildAckMap(draws);
    expect(findUnacknowledgedAlerts(draws, ack)).toEqual([]);
    expect(findUnacknowledgedAlerts([sampleDraw(20_000)], ack)).toEqual([]);
  });

  test("รับทราบแล้วแต่ยอดเกินเพิ่มขึ้น หรือมีเลขใหม่เกินเพิ่ม → เด้งเตือนใหม่", () => {
    const ack = buildAckMap([sampleDraw(50_000, "05")]);

    // ยอดเกินเพิ่มขึ้น
    const increased = [sampleDraw(80_000, "05")];
    expect(findUnacknowledgedAlerts(increased, ack)).toEqual(increased);

    // มีเลขใหม่เกินเพิ่ม (แสดงเฉพาะเลขใหม่ที่ยังไม่ได้รับทราบ)
    const combined: DrawOverLimitAlert[] = [
      {
        drawId: "draw-1",
        drawName: "ลาว 18/12",
        items: [...sampleDraw(50_000, "05").items, ...sampleDraw(30_000, "99").items],
      },
    ];
    expect(findUnacknowledgedAlerts(combined, ack)).toEqual([sampleDraw(30_000, "99")]);
  });

  test("pruneAckMap ตัดคีย์ของเลขที่กลับไปไม่เกินแล้วออก (ถ้ากลับมาเกินอีกจะเด้งใหม่)", () => {
    const first = sampleDraw(50_000, "05");
    const ack = buildAckMap([first]);
    expect(ack[overLimitKey("draw-1", first.items[0]!)]).toBe(50_000);

    // ไม่มีเลขเกินแล้ว → ล้างคีย์ออก
    const pruned = pruneAckMap(ack, []);
    expect(pruned).toEqual({});

    // กลับมาเกินอีกแม้ยอดน้อยกว่าเดิม → เด้งเตือนใหม่
    expect(findUnacknowledgedAlerts([sampleDraw(10_000, "05")], pruned)).toEqual([sampleDraw(10_000, "05")]);
  });
});
