import { describe, expect, test } from "bun:test";

import { parseTicket, type ParsedBet } from "@/lottery/parser";

/** ย่อรายการแทงเป็นข้อความบรรทัดเดียว: "เลข ฝั่ง สกุล ยอด" */
/**
 * ตัวแยกล้วน ๆ ไม่มีเงื่อนไขที่ติดมากับระบบ — ใช้ในเทสต์ไวยากรณ์ที่กฎ "{N} {A}" ของระบบเปลี่ยนผล
 * (บรรทัดเลขล้วนเว้นวรรคถูกอ่านเป็น เลข=ยอด — ผลจริงในระบบดู built-in-read-rules.test.ts)
 */
const parseNative = (text: string, options: Parameters<typeof parseTicket>[1] = {}) =>
  parseTicket(text, { ...options, builtInRules: false });
const brief = (bets: ParsedBet[]) => bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`);

describe("parseTicket — ข้อความตัวอย่างจากกลุ่ม", () => {
  test("243=150 → 3 ตัวบน กีบคูณ 1,000", () => {
    const ticket = parseTicket("243=150");
    expect(brief(ticket.bets)).toEqual(["243 TOP LAK 150000"]);
    expect(ticket.bets[0].digits).toBe(3);
    expect(ticket.needsReview).toBe(false);
  });

  test("หลายเลขคั่นด้วยจุด ได้ยอดเท่ากันทุกเลข", () => {
    const ticket = parseTicket("819.859.899.419.459.499=50");
    expect(ticket.bets).toHaveLength(6);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 50_000)).toBe(true);
    expect(ticket.typedTotal).toBe(300);
  });

  test("คำกำกับฝั่งหน้ายอด (=ບ10) = ท้ายยอด (=10ບ) — เลข 2 และ 3 ตัวปนกัน พร้อมยอดรวมท้ายบรรทัด", () => {
    const ticket = parseTicket("09.49.89.689=ບ10 ລວມ40");
    expect(brief(ticket.bets)).toEqual(["09 TOP LAK 10000", "49 TOP LAK 10000", "89 TOP LAK 10000", "689 TOP LAK 10000"]);
    expect(ticket.declaredTotal).toBe(40);
    expect(ticket.needsReview).toBe(false);

    expect(brief(parseTicket("49=ລ10").bets)).toEqual(["49 BOTTOM LAK 10000"]);
    expect(brief(parseTicket("49=ບລ 10").bets)).toEqual(["49 TOP LAK 10000", "49 BOTTOM LAK 10000"]);
    expect(brief(parseTicket("49=ລ່າງ20").bets)).toEqual(["49 BOTTOM LAK 20000"]);
    // เลข 3 ตัวลงล่างไม่ได้ — รอตรวจเหมือน =10ລ
    expect(parseTicket("689=ລ10").issues[0]?.code).toBe("THREE_DIGIT_BOTTOM");
  });

  test("หลายบรรทัดในข้อความเดียว = โพยเดียว", () => {
    const ticket = parseTicket("30.70=200\n32.72=300");
    expect(brief(ticket.bets)).toEqual([
      "30 TOP LAK 200000",
      "70 TOP LAK 200000",
      "32 TOP LAK 300000",
      "72 TOP LAK 300000",
    ]);
    expect(ticket.bets.map((b) => b.line)).toEqual([1, 1, 2, 2]);
  });

  test("ລ່າງ = ล่าง", () => {
    const ticket = parseTicket("30.70=100ລ່າງ\n32.72=200ລ່າງ");
    expect(brief(ticket.bets)).toEqual([
      "30 BOTTOM LAK 100000",
      "70 BOTTOM LAK 100000",
      "32 BOTTOM LAK 200000",
      "72 BOTTOM LAK 200000",
    ]);
  });

  test("20;25-5 = ; คั่นเลข ขีดคั่นยอด", () => {
    expect(brief(parseTicket("20;25-5").bets)).toEqual(["20 TOP LAK 5000", "25 TOP LAK 5000"]);
    expect(brief(parseTicket("20;25;325-10ລ່າງ").bets)).toEqual([]);
    expect(brief(parseTicket("20 ; 25 - 5ບລ").bets)).toEqual([
      "20 TOP LAK 5000",
      "20 BOTTOM LAK 5000",
      "25 TOP LAK 5000",
      "25 BOTTOM LAK 5000",
    ]);
  });

  test("=2ລ່າງ1 = เลข 2 ตัวล่าง เลขละ 1 · จำนวนหลักไม่ตรงกับเลข → รอตรวจ", () => {
    const ticket = parseTicket("31,71,09=2ล่าง1\nແກ້ມ");
    expect(brief(ticket.bets)).toEqual(["31 BOTTOM LAK 1000", "71 BOTTOM LAK 1000", "09 BOTTOM LAK 1000"]);
    expect(ticket.issues).toEqual([]);
    expect(brief(parseTicket("31.71=2ລ່າງ5").bets)).toEqual(["31 BOTTOM LAK 5000", "71 BOTTOM LAK 5000"]);
    // ไม้เอกวางหลังสระอา (ລາ່ງ) หน้าจอดูเหมือนกัน
    expect(brief(parseTicket("31=2ລາ່ງ1").bets)).toEqual(["31 BOTTOM LAK 1000"]);
    expect(brief(parseTicket("123=3ໂຕບົນ5").bets)).toEqual(["123 TOP LAK 5000"]);
    expect(parseTicket("123.31=2ລ່າງ1").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    // ไม่มียอดตามหลัง = ยอด 2 ล่างตามเดิม
    expect(brief(parseTicket("31=2ລ່າງ").bets)).toEqual(["31 BOTTOM LAK 2000"]);
  });

  test("฿ = บาท ไม่คูณ และคั่นเลขด้วยขีดได้", () => {
    expect(brief(parseTicket("788-778-678=300฿").bets)).toEqual([
      "788 TOP THB 300",
      "778 TOP THB 300",
      "678 TOP THB 300",
    ]);
  });

  test("1000*1000฿ = บน 1000 × ล่าง 1000", () => {
    const ticket = parseTicket("78.87=1000*1000฿");
    expect(brief(ticket.bets)).toEqual([
      "78 TOP THB 1000",
      "78 BOTTOM THB 1000",
      "87 TOP THB 1000",
      "87 BOTTOM THB 1000",
    ]);
    expect(ticket.typedTotal).toBe(4000);
  });

  test("ບລ = บนและล่างฝั่งละเท่ายอดที่พิมพ์", () => {
    const ticket = parseTicket("38.78.33.73=300ບລ");
    expect(ticket.bets).toHaveLength(8);
    expect(brief(ticket.bets).slice(0, 2)).toEqual(["38 TOP LAK 300000", "38 BOTTOM LAK 300000"]);
    expect(ticket.typedTotal).toBe(2400);
  });

  test("คั่นเลขด้วย / ได้", () => {
    expect(parseTicket("232/272/432/472=150").bets.map((b) => b.number)).toEqual(["232", "272", "432", "472"]);
  });

  test("โพยที่มียอดรวม (ລວມ) ตรงกับที่คิดได้", () => {
    const ticket = parseTicket(
      ["74=20", "574=10", "47=20", "547=10", "", "77=20", "577=10", "", "87=20", "587=10", "", "78=20", "578=10", "ລວມ150"].join(
        "\n",
      ),
    );
    expect(ticket.bets).toHaveLength(10);
    expect(ticket.declaredTotal).toBe(150);
    expect(ticket.typedTotal).toBe(150);
    expect(ticket.needsReview).toBe(false);
  });

  test("รูปแบบ เลข-ยอด และเลขลาว", () => {
    const ticket = parseTicket("762-໕\n35-5\nລວມ10");
    expect(brief(ticket.bets)).toEqual(["762 TOP LAK 5000", "35 TOP LAK 5000"]);
    expect(ticket.needsReview).toBe(false);
  });

  test("รูปแบบ เลข;ยอด — บรรทัดท้ายที่ไม่มียอดใช้ยอดของบรรทัดด้านบน", () => {
    const ticket = parseTicket("772;5\n319;10\n399");
    expect(brief(ticket.bets)).toEqual(["772 TOP LAK 5000", "319 TOP LAK 10000", "399 TOP LAK 10000"]);
    expect(ticket.issues).toEqual([]);
    // หลังยอดรวม = ปิดโพยแล้ว ไม่ยืมยอดด้านบน → ยังรอตรวจ
    const closed = parseTicket("772;5\n319;10\nລວມ15\n399");
    expect(closed.issues).toEqual([{ code: "NO_AMOUNT", line: 4, text: "399" }]);
    expect(closed.needsReview).toBe(true);
  });
});

describe("parseTicket — กติกา", () => {
  test("ตัวคูณกีบตั้งค่าได้ และไม่มีผลกับบาท", () => {
    expect(brief(parseTicket("32=150000\n72=300฿", { lakMultiplier: 1 }).bets)).toEqual([
      "32 TOP LAK 150000",
      "72 TOP THB 300",
    ]);
  });

  test("คงศูนย์นำหน้าของเลข", () => {
    expect(parseTicket("06.00=10").bets.map((b) => b.number)).toEqual(["06", "00"]);
  });

  test("คำกำกับสลับลำดับและเขียนแบบไทยได้", () => {
    expect(brief(parseTicket("32=100฿ລ່າງ\n72=100 ล่าง บาท\n11=50 บน").bets)).toEqual([
      "32 BOTTOM THB 100",
      "72 BOTTOM THB 100",
      "11 TOP LAK 50000",
    ]);
  });

  test("มีช่องว่างรอบเครื่องหมายและยอดคั่นหลักพันได้", () => {
    expect(brief(parseTicket("74 = 1,000 ฿").bets)).toEqual(["74 TOP THB 1000"]);
  });

  test("ตัดอักขระล่องหนที่ติดมากับการ copy", () => {
    const zeroWidthSpace = String.fromCharCode(0x200b);
    expect(brief(parseTicket(`${zeroWidthSpace}32=1${zeroWidthSpace}00`).bets)).toEqual(["32 TOP LAK 100000"]);
  });

  test("ยอดรวมไม่ตรง → รอตรวจ", () => {
    const ticket = parseTicket("74=20\n47=20\nລວມ50");
    expect(ticket.bets).toHaveLength(2);
    expect(ticket.issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("เลข 3 ตัวลงล่างอย่างเดียวไม่ได้ → รอตรวจ ไม่สร้างรายการ", () => {
    const ticket = parseTicket("243=100ລ່າງ");
    expect(ticket.bets).toEqual([]);
    expect(ticket.issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
    expect(parseTicket("26.243=100ລ່າງ").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
  });

  test("บนล่าง (ບລ / บน×ล่าง) ใช้ได้เฉพาะเลข 2 ตัว → เลข 3 ตัวลงบนอย่างเดียวด้วยยอดบน", () => {
    const brief = (text: string) =>
      parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("243=100ບລ")).toEqual(["243 TOP 100"]);
    expect(brief("243=100*50")).toEqual(["243 TOP 100"]);
    expect(parseTicket("243=100ບລ").issues).toEqual([]);
  });

  test("ຫລັກ2-9 → เติมหลักร้อยหน้าเลข 2 ตัวทุกตัวด้านบน เป็นเลข 3 ตัวบน", () => {
    const ticket = parseTicket("08-48-88=20\n05-45-85=20\nຫລັກ2-9=5", { lakMultiplier: 1 });
    const hundreds = ticket.bets.filter((b) => b.line === 3);

    expect(ticket.issues).toEqual([]);
    expect(hundreds.map((b) => b.number)).toEqual(
      ["208", "248", "288", "205", "245", "285", "908", "948", "988", "905", "945", "985"],
    );
    expect(hundreds.every((b) => b.digits === 3 && b.position === "TOP" && b.amount === 5)).toBe(true);
    expect(ticket.typedTotal).toBe(6 * 20 + 12 * 5);
  });

  test("ຫລັກ — เลขซ้ำด้านบนนับครั้งเดียว · ไม่มีเลข 2 ตัวด้านบน / ขอล่าง → รอตรวจ", () => {
    const codes = (text: string) => parseTicket(text).issues.map((i) => i.code);

    expect(parseTicket("08=20\n08=10ລ່າງ\nหลัก 3=5").bets.filter((b) => b.line === 3).map((b) => b.number)).toEqual([
      "308",
    ]);
    expect(codes("ຫລັກ2-9=5")).toEqual(["UNREADABLE"]);
    expect(codes("08=20\nຫລັກ2-9=5ລ່າງ")).toEqual(["THREE_DIGIT_BOTTOM"]);
    expect(codes("08=20\nຫລັກ23=5")).toEqual(["BAD_NUMBER"]);
  });

  test("ຫລັກ — บรรทัดเลข 2 ตัวไม่มียอดด้านบน = เลขฐานเท่านั้น · ໂຕ / ฿ / ລາວ · เอาแต่3โต เป็นหมายเหตุ", () => {
    const ticket = parseNative("32 72 11 51 91\nຫຼັກ 1 .3 .5ໂຕ500฿ລາວ\nเอาแต่3โต");

    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["เอาแต่3โต"]);
    expect(ticket.bets.map((b) => b.number)).toEqual(
      ["132", "172", "111", "151", "191", "332", "372", "311", "351", "391", "532", "572", "511", "551", "591"],
    );
    expect(ticket.bets.every((b) => b.digits === 3 && b.position === "TOP" && b.currency === "THB" && b.amount === 500)).toBe(
      true,
    );
    expect(ticket.typedTotal).toBe(15 * 500);
  });

  test("บรรทัดเลขไม่มียอดที่ไม่ได้ตามด้วย ຫລັກ ยังรอตรวจ", () => {
    expect(parseNative("32 72 11\n45=20").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
    expect(parseNative("32 72 11\nຫລັກ1=5ລ່າງ").issues.map((i) => i.code)).toEqual(["NO_AMOUNT", "THREE_DIGIT_BOTTOM"]);
  });

  test("หลายชุด เลขฐาน + ລັກN ไม่มียอด · ໂຕ20 ບລ ເອົາທັງ2-3ໂຕ ท้ายสุด = ยอดเดียวกันทุกชุด", () => {
    const message = [
      "04/44/84/17/57/97/08/48/88",
      "ລັກ2",
      "16/56/96/12/52/92/15/55/95",
      "ລັກ3",
      "22/62",
      "ລັກ8",
      "ໂຕ20 ບລ ເອົາທັງ2-3ໂຕ",
    ].join("\n");
    const ticket = parseTicket(message, { lakMultiplier: 1 });
    const brief = (line: number) =>
      ticket.bets.filter((b) => b.line === line).map((b) => `${b.number} ${b.position} ${b.amount}`);

    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    // ชุดสุดท้าย: เลขฐานบน+ล่างลงแถวเลขฐาน · เลข 3 ตัวบนอย่างเดียวลงแถว ລັກ
    expect(brief(5)).toEqual(["22 TOP 20", "22 BOTTOM 20", "62 TOP 20", "62 BOTTOM 20"]);
    expect(brief(6)).toEqual(["822 TOP 20", "862 TOP 20"]);
    expect(brief(2)).toEqual(
      ["204", "244", "284", "217", "257", "297", "208", "248", "288"].map((n) => `${n} TOP 20`),
    );
    expect(brief(4).map((b) => b.split(" ")[0])).toEqual(["316", "356", "396", "312", "352", "392", "315", "355", "395"]);
    // เลขฐาน 20 ตัว × บน+ล่าง + เลข 3 ตัว 20 ตัว
    expect(ticket.bets).toHaveLength(20 * 2 + 20);
    expect(ticket.typedTotal).toBe(60 * 20);
  });

  test("ชุด ລັກ ไม่มียอด — ไม่มี ເອົາທັງ2-3 = เลข 3 ตัวอย่างเดียว · ไม่มีบรรทัดยอด / ไม่มีเลขฐาน → รอตรวจ", () => {
    const three = parseTicket("04/44\nລັກ2\n22\nລັກ8\nໂຕ20", { lakMultiplier: 1 });
    expect(three.issues).toEqual([]);
    expect(three.bets.map((b) => `${b.number} ${b.position}`)).toEqual(["204 TOP", "244 TOP", "822 TOP"]);

    // เลข 3 ตัวล้วน + ບລ → ลงบนอย่างเดียว · ລ່າງ ล้วนลงไม่ได้
    const threeBoth = parseTicket("04/44\nລັກ2\nໂຕ20 ບລ", { lakMultiplier: 1 });
    expect(threeBoth.issues).toEqual([]);
    expect(threeBoth.bets.map((b) => `${b.number} ${b.position}`)).toEqual(["204 TOP", "244 TOP"]);
    expect(parseTicket("04/44\nລັກ2\nໂຕ20 ລ່າງ").issues.map((i) => i.code)).toEqual(["NO_AMOUNT", "NO_AMOUNT", "THREE_DIGIT_BOTTOM"]);
    expect(parseTicket("04/44\nລັກ2").issues.map((i) => i.code)).toEqual(["NO_AMOUNT", "NO_AMOUNT"]);
    expect(parseTicket("ລັກ2\nໂຕ20").issues.map((i) => i.code)).toEqual(["UNREADABLE", "UNREADABLE"]);
    // ເອົາທັງ2-3ໂຕ แยกบรรทัดก่อนยอดก็ได้ และเก็บเป็นหมายเหตุ
    const both = parseTicket("04\nລັກ2\nເອົາທັງ2-3ໂຕ\n=20");
    expect(both.notes).toEqual(["ເອົາທັງ2-3ໂຕ"]);
    expect(both.bets.map((b) => b.number)).toEqual(["04", "204"]);
  });

  test("บรรทัดเลขเดี่ยวที่ไม่มียอดติดกัน ตามด้วยเลขเดี่ยวที่มียอด → ใช้ยอดเดียวกัน", () => {
    const ticket = parseTicket("919\n959\n999\n911\n951\n991\n914\n954\n994\n909\n949\n989=10");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => b.number)).toEqual(
      ["919", "959", "999", "911", "951", "991", "914", "954", "994", "909", "949", "989"],
    );
    expect(ticket.bets.map((b) => b.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 10_000)).toBe(true);
    expect(ticket.typedTotal).toBe(120);

    const both = parseTicket("32\n72=20ບລ", { lakMultiplier: 1 });
    expect(both.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["32 TOP 20", "32 BOTTOM 20", "72 TOP 20", "72 BOTTOM 20"],
    );
  });

  test("โพยเลขเดี่ยวที่ copy มาจาก WhatsApp (อักขระล่องหน / ขีดนำหน้า / ตัวเต็มความกว้าง) → ยังใช้ยอดเดียวกัน", () => {
    const numbers = ["919", "959", "999", "911", "951", "991", "914", "954", "994", "909", "949"];
    const slip = [...numbers, "989=10"];
    const variants = {
      // LRM / RLM / bidi isolate ที่ WhatsApp Web/Desktop แทรกหน้า-หลังแต่ละบรรทัด
      lrm: slip.map((l) => `‎${l}`).join("\n"),
      rlm: slip.map((l) => `${l}‏`).join("\n"),
      isolate: slip.map((l) => `⁦${l}⁩`).join("\n"),
      firstOnly: `‎${slip.join("\n")}`,
      dash: [...numbers, "- 989=10"].join("\n"),
      dot: [...numbers, ".989=10"].join("\n"),
      fullWidthEquals: [...numbers, "989＝10"].join("\n"),
      fullWidthDigits: slip.join("\n").replace(/\d/g, (d) => String.fromCharCode(0xff10 + Number(d))),
    };
    for (const [name, text] of Object.entries(variants)) {
      const ticket = parseTicket(text);
      expect({ name, issues: ticket.issues }).toEqual({ name, issues: [] });
      expect(ticket.bets.map((b) => b.number)).toEqual([...numbers, "989"]);
      expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 10_000)).toBe(true);
      expect(ticket.typedTotal).toBe(120);
    }
  });

  test("เลขเดี่ยวไม่มียอด + บรรทัดหลายเลขที่มียอด → ใช้ยอดด้านล่าง (509,549,589 ໂຕ20)", () => {
    const ticket = parseTicket("09\n49\n89\n509,549,589 ໂຕ20\n009,049,089,043, 43ໂຕ20\nລາວ", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["ລາວ"]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount} @${b.line}`)).toEqual([
      "09 20 @1", "49 20 @2", "89 20 @3", "509 20 @4", "549 20 @4", "589 20 @4",
      "009 20 @5", "049 20 @5", "089 20 @5", "043 20 @5", "43 20 @5",
    ]);
    expect(parseTicket("919\n32 72=10").issues).toEqual([]);
  });

  test("เลขเดี่ยวไม่มียอดที่ไม่ได้ตามด้วยบรรทัดที่มียอด / ยอดใช้กับเลขไม่ได้ ยังรอตรวจ", () => {
    const codes = (text: string) => parseTicket(text).issues.map((i) => i.code);
    expect(codes("919\nລວມ10\n959=10")).toEqual(["NO_AMOUNT"]);
    expect(codes("919\n959=10ລ່າງ")).toEqual(["NO_AMOUNT", "THREE_DIGIT_BOTTOM"]);
    expect(codes("919\n59=10ລ່າງ")).toEqual(["NO_AMOUNT"]);
  });

  test("ປ່ອງ3 → ทุกเลขที่ไม่มียอดในบรรทัดติดกันด้านบน เลขละ 3", () => {
    const ticket = parseNative("24\n64\n07\n47\n87\nປ່ອງ3");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => b.number)).toEqual(["24", "64", "07", "47", "87"]);
    expect(ticket.bets.map((b) => b.line)).toEqual([1, 2, 3, 4, 5]);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 3000)).toBe(true);
    expect(ticket.typedTotal).toBe(15);

    // หลายเลขในบรรทัดเดียว + คำกำกับฝั่ง
    const both = parseNative("24 64\n07\nປ່ອງ5ບລ", { lakMultiplier: 1 });
    expect(both.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["24 TOP 5", "24 BOTTOM 5", "64 TOP 5", "64 BOTTOM 5", "07 TOP 5", "07 BOTTOM 5"],
    );
  });

  test("ປອ່ງ (วางไม้เอกผิดที่) อ่านเหมือน ປ່ອງ", () => {
    const ticket = parseTicket("379.793.396.397ປອ່ງ5\n79.93.96.97ປອ່ງ10", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(
      ["379 5", "793 5", "396 5", "397 5", "79 10", "93 10", "96 10", "97 10"],
    );
    expect(parseTicket("24\n64\nປອ່ງ3").issues).toEqual([]);
  });

  test("ขีดยาว – — − (จากผลอ่านรูป) อ่านเหมือนขีด -", () => {
    const ticket = parseTicket("76-5\n076–2\n036—2\n732−3", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["76 5", "076 2", "036 2", "732 3"]);
  });

  test("ຮູ3 / รู3 / ป่อง3 อ่านเหมือน ປ່ອງ3", () => {
    for (const word of ["ຮູ", "รู", "ป่อง", "ປອງ"]) {
      const ticket = parseTicket(`24\n64\n${word}3`);
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["24 3000", "64 3000"]);
    }
  });

  test("บรรทัด ໂຕ10 / =10 ที่ไม่มีเลข → ทุกเลขที่ไม่มียอดด้านบน (ปน 2 และ 3 ตัว) เลขละ 10", () => {
    const ticket = parseTicket("173\n133\n350\n354\n73\n33\n50\n54\nໂຕ10", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["173 TOP 10", "133 TOP 10", "350 TOP 10", "354 TOP 10", "73 TOP 10", "33 TOP 10", "50 TOP 10", "54 TOP 10"],
    );
    expect(ticket.bets.map((b) => b.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(parseTicket("173\n33\n=10").issues).toEqual([]);
    // =ໂຕ5฿ / ໂຕ=5 — ใส่ทั้ง = และ ໂຕ
    const baht = parseTicket("211\n251\n291\n=ໂຕ5฿");
    expect(baht.issues).toEqual([]);
    expect(baht.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual(
      ["211 TOP THB 5", "251 TOP THB 5", "291 TOP THB 5"],
    );
    expect(parseTicket("211\n251\nໂຕ=5").issues).toEqual([]);
    // ไม่มีเลขรอด้านบน → ยังรอตรวจ
    expect(parseTicket("33=5\nໂຕ10").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });

  test("หัวยอดก่อนเลข (ລາວ ບົນ-ລ່າງ ຮູ10) → ยอดของบรรทัดเลขที่ไม่มียอดด้านล่าง", () => {
    const ticket = parseTicket("ລາວ ບົນ-ລ່າງ ຮູ10\n\n08,80,02,20,93,39\n95,59,98,89,56,65", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBeNull(); // ລາວ ຮູ10 ไม่ใช่ยอดรวม
    expect(ticket.bets).toHaveLength(24);
    expect(ticket.bets.slice(0, 2).map((b) => `${b.number} ${b.position} ${b.amount} @${b.line}`)).toEqual(
      ["08 TOP 10 @3", "08 BOTTOM 10 @3"],
    );
    expect(ticket.bets.every((b) => b.amount === 10)).toBe(true);
    expect(ticket.typedTotal).toBe(240);

    // บรรทัดที่มียอดเองใช้ยอดของตัวเอง · หัวยอดใหม่แทนหัวเดิม
    const mixed = parseTicket("ໂຕ10\n123\n45=5\nບົນ ຮູ2฿\n67", { lakMultiplier: 1 });
    expect(mixed.issues).toEqual([]);
    expect(mixed.bets.map((b) => `${b.number} ${b.currency} ${b.amount}`)).toEqual(["123 LAK 10", "45 LAK 5", "67 THB 2"]);
  });

  test("หัวยอดที่ไม่มีเลขด้านล่าง / เลข 3 ตัวใต้หัวล่าง → รอตรวจ", () => {
    const codes = (text: string) => parseTicket(text).issues.map((i) => i.code);
    expect(codes("ລາວ ບົນ-ລ່າງ ຮູ10")).toEqual(["UNREADABLE"]);
    expect(codes("ລ່າງ ຮູ10\n123")).toEqual(["THREE_DIGIT_BOTTOM"]);
    expect(codes("ລາວ200,000")).toEqual([]);
  });

  test("90 91 960 / 06 906:20 — บรรทัดที่มีเลข 3 ตัวไม่มียอดได้ยอดของบรรทัดล่าง (: คั่นยอด)", () => {
    const ticket = parseNative("90 91 960\n06 906:20");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount} @${b.line}`)).toEqual([
      "90 20000 @1", "91 20000 @1", "960 20000 @1", "06 20000 @2", "906 20000 @2",
    ]);
  });

  test("หลายชุด เลข=ยอด ในบรรทัดเดียว (10.50=3 510.550=1)", () => {
    const ticket = parseTicket("10.50.90.26.66=3 510.550.590.526.566=1", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual([
      "10 3", "50 3", "90 3", "26 3", "66 3", "510 1", "550 1", "590 1", "526 1", "566 1",
    ]);
    expect(ticket.bets.every((b) => b.line === 1)).toBe(true);
    const brief = (text: string) => parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("32=10 72=5ບລ 123=2")).toEqual(["32 TOP 10", "72 TOP 5", "72 BOTTOM 5", "123 TOP 2"]);
    // ตัวคั่นค้างหน้า = ในชุดถัดไป ("93.=5")
    const trailing = parseTicket("11.51.91=5 31.71.09.49.89.22.62.13.53.93.=5", { lakMultiplier: 1 });
    expect(trailing.issues).toEqual([]);
    expect(trailing.bets.map((b) => b.number)).toEqual(["11", "51", "91", "31", "71", "09", "49", "89", "22", "62", "13", "53", "93"]);
    expect(trailing.bets.every((b) => b.position === "TOP" && b.amount === 5)).toBe(true);
    // ตัวคั่นค้างระหว่างชุด (" ../")
    const dotted = parseTicket(
      "11-51-91-00-01-10-20-60=5 ../211-251-291-400-420-460-700-701-00-11-09-49-89-06-46-86-106-=3",
      { lakMultiplier: 1 },
    );
    expect(dotted.issues).toEqual([]);
    expect(dotted.bets.filter((b) => b.amount === 5)).toHaveLength(8);
    expect(dotted.bets.filter((b) => b.amount === 3).map((b) => b.number)).toEqual([
      "211", "251", "291", "400", "420", "460", "700", "701", "00", "11", "09", "49", "89", "06", "46", "86", "106",
    ]);
    // = หลายตัวโดยไม่มีเลขชุดใหม่คั่น → ยังรอตรวจ
    expect(parseTicket("32=100=200").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });

  test("ตัวท้ายเป็น บน*ล่าง = ยอด ไม่ว่าคั่นด้วยอะไร (14/7*7)", () => {
    const ticket = parseTicket(
      "14/7*7\n54\n94\n18\n58\n98/7*7\n01/7*5\n41/5*5\n81/5*5\n30/5*5\n70/5*5\n24/3*3\n64/5*5\n46/3*3\n114/5\n154\n194/5\n701/3\n791/3\n912/3\n058/3\n396/3\n402/3",
      { lakMultiplier: 1 },
    );
    expect(ticket.issues).toEqual([]);
    const at = (n: number) => ticket.bets.filter((b) => b.line === n).map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(at(2)).toEqual(["54 TOP 7", "54 BOTTOM 7"]);
    expect(at(7)).toEqual(["01 TOP 7", "01 BOTTOM 5"]);
    expect(at(16)).toEqual(["154 TOP 5"]);
    expect(at(21)).toEqual(["058 TOP 3"]);
    expect(ticket.bets).toHaveLength(37);

    const brief = (text: string) => parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("32 72 50*50")).toEqual(["32 TOP 50", "32 BOTTOM 50", "72 TOP 50", "72 BOTTOM 50"]);
    expect(brief("243/5*5")).toEqual(["243 TOP 5"]);
  });

  test("ตัวท้ายเป็นเลขหลักเดียว = ยอดเสมอ (ไม่มีใครแทงเลขตัวเดียว) ไม่ว่าคั่นด้วยอะไร", () => {
    const brief = (text: string) =>
      parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("030/3\n070/3")).toEqual(["030 TOP 3", "070 TOP 3"]);
    expect(brief("030 3")).toEqual(["030 TOP 3"]);
    expect(brief("030.3")).toEqual(["030 TOP 3"]);
    expect(brief("35 5")).toEqual(["35 TOP 5"]);
    expect(brief("32_72_5")).toEqual(["32 TOP 5", "72 TOP 5"]);
    expect(brief("32 72 5ບລ")).toEqual(["32 TOP 5", "32 BOTTOM 5", "72 TOP 5", "72 BOTTOM 5"]);
  });

  test("/ + เลขหลักเดียว = ยอด · บรรทัดต่อที่มีเลข 3 ตัวได้ยอดของบรรทัดล่าง", () => {
    const ticket = parseTicket("19.59.99.06.46.86.18.58.98/2\n506.546\n 586.599.598/1", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount} @${b.line}`)).toEqual([
      "19 2 @1", "59 2 @1", "99 2 @1", "06 2 @1", "46 2 @1", "86 2 @1", "18 2 @1", "58 2 @1", "98 2 @1",
      "506 1 @2", "546 1 @2", "586 1 @3", "599 1 @3", "598 1 @3",
    ]);
    expect(ticket.typedTotal).toBe(9 * 2 + 5 * 1);
    // หลายเลขคั่นด้วย / และหลัง / ตัวสุดท้ายเป็นเลข 2-3 หลัก → ยังเป็นเลขแทงทั้งหมด
    expect(parseTicket("32/72/50").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
  });

  test("เลขเดียว / ยอด (96/50) = เลข 96 ยอด 50 — เว้นแต่ใต้บรรทัดมียอดหรือ ຫລັກ รออยู่", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("96/50")).toEqual(["96 TOP 50000"]);
    expect(brief("19 59 99/50")).toEqual(["19 TOP 50000", "59 TOP 50000", "99 TOP 50000"]);
    const two = parseTicket("39 79 19 59 99/11บล\n119 159 199 939 979/5");
    expect(two.issues).toEqual([]);
    expect(two.bets.filter((b) => b.amount === 11000)).toHaveLength(10);
    expect(two.bets.filter((b) => b.amount === 5000).map((b) => b.number)).toEqual(["119", "159", "199", "939", "979"]);
    expect(brief("18.58/10ບລ")).toEqual(["18 TOP 10000", "18 BOTTOM 10000", "58 TOP 10000", "58 BOTTOM 10000"]);
    expect(brief("96/50\n32/10ບລ")).toEqual(["96 TOP 50000", "32 TOP 10000", "32 BOTTOM 10000"]);
    expect(brief("96/50\nໂຕ5")).toEqual(["96 TOP 5000", "50 TOP 5000"]);
    expect(brief("22/62\nລັກ8=5")).toEqual(["822 TOP 5000", "862 TOP 5000"]);
  });

  test("บรรทัดเลขล้วนเว้นวรรคเหนือ ຫລັກ = เลขฐาน ไม่ใช่ เลข=ยอด", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("04 44\nລັກ2\nໂຕ20")).toEqual(["204 TOP 20000", "244 TOP 20000"]);
    expect(parseTicket("32 72 11\nຫຼັກ 1 .3 .5ໂຕ500฿").bets.map((b) => b.number)).toEqual([
      "132", "172", "111", "332", "372", "311", "532", "572", "511",
    ]);
  });

  test("24;64;28=100*50 — มี = ตัวเดียว ; หน้า = คั่นระหว่างเลข", () => {
    const ticket = parseTicket("24;64;28;68;25;65;26;66;36;76;34;74=100*50\nລວມ1.800");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(24);
    expect(ticket.bets.slice(0, 2).map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["24 TOP 100000", "24 BOTTOM 50000"],
    );
    expect(ticket.declaredTotal).toBe(1800);
    expect(ticket.typedTotal).toBe(1800);
  });

  test("23:63:20บล — : คั่นทั้งเลขและยอด เมื่อยอดมีคำกำกับต่อท้าย", () => {
    const ticket = parseTicket("23:63:20บล\nลวม 80เล", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["23 TOP 20", "23 BOTTOM 20", "63 TOP 20", "63 BOTTOM 20"],
    );
    expect(ticket.typedTotal).toBe(80);
    expect(ticket.declaredTotal).toBe(80);
    // ไม่มีคำกำกับ → ตัวท้ายอาจเป็นเลข ยังส่งให้คนตรวจ
    expect(parseTicket("23:63:20").needsReview).toBe(true);
  });

  test("06;46;506 hu 20 — hu = ຮູ · ; คั่นระหว่างเลขเมื่อมีคำคั่นยอดแล้ว", () => {
    const ticket = parseTicket("06;46;86;506;546;586 hu 20", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["06 TOP 20", "46 TOP 20", "86 TOP 20", "506 TOP 20", "546 TOP 20", "586 TOP 20"],
    );
    expect(parseTicket("06;46 HU20").issues).toEqual([]);
    // ไม่มีคำคั่นยอด → ; ยังเป็นตัวคั่นเลขกับยอดเหมือนเดิม
    expect(parseTicket("772;5", { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["772 5"]);
  });

  test("ตัวละ20฿บนล่าง ใต้เลขปน 2/3 ตัว → เลข 3 ตัวบนอย่างเดียว · เลข 2 ตัวบนล่าง", () => {
    const ticket = parseTicket("952\n208\n876\n76\n02\n67\n\nตัวละ20฿บนล่าง");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual([
      "952 TOP THB 20", "208 TOP THB 20", "876 TOP THB 20",
      "76 TOP THB 20", "76 BOTTOM THB 20", "02 TOP THB 20", "02 BOTTOM THB 20", "67 TOP THB 20", "67 BOTTOM THB 20",
    ]);
    expect(parseTicket("952\n76\n\nໂຕລະ20฿ບົນລ່າງ").issues).toEqual([]);
    // เลข 3 ตัวล้วน + บนล่าง → ลงบน 20 ตามปกติ
    const three = parseTicket("952\n208\nตัวละ20บนล่าง", { lakMultiplier: 1 });
    expect(three.issues).toEqual([]);
    expect(three.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(["952 TOP 20", "208 TOP 20"]);
  });

  test("255=ໂຕ5ພັນ — ໂຕ หลัง = · เลขด้านบนที่ไม่มียอดได้ยอดของบรรทัดล่าง แยกเป็นชุด ๆ", () => {
    const ticket = parseTicket("237\n247\n257\n255=ໂຕ5ພັນ\n115\n155\n195\n124\n164\n15\n55\n95\n24\n64=ໂຕ2ພັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual([
      "237 5000", "247 5000", "257 5000", "255 5000",
      "115 2000", "155 2000", "195 2000", "124 2000", "164 2000", "15 2000", "55 2000", "95 2000", "24 2000", "64 2000",
    ]);
    expect(ticket.typedTotal).toBe(4 * 5 + 10 * 2);
    expect(parseTicket("33=ຮູລະ10ບລ").bets).toHaveLength(2);
  });

  test("ລວມ80฿ และไม่มีคำบอกกีบในโพย → รายการที่ไม่ได้ระบุสกุลเงินเป็นบาท", () => {
    const ticket = parseTicket("760=10\n60=20*10\n06=20*10\nລວມ70฿");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.every((b) => b.currency === "THB")).toBe(true);
    expect(ticket.bets.map((b) => b.amount)).toEqual([10, 20, 10, 20, 10]);
    // มีคำบอกกีบในโพย → ไม่เปลี่ยน
    expect(parseTicket("760=10₭\nລວມ10฿").bets[0].currency).toBe("LAK");
  });

  test("ยอดรวมที่บอกฝั่ง (30.000 ເລກລ່າງ) = รายการด้านบนที่ไม่ได้ระบุฝั่งลงฝั่งนั้น", () => {
    const ticket = parseTicket("84=20\n44=5\n04=5\n__\n30.000 ເລກລ່າງ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
      ["84 BOTTOM 20000", "44 BOTTOM 5000", "04 BOTTOM 5000"],
    );
    expect(ticket.declaredTotal).toBe(30);
    expect(ticket.typedTotal).toBe(30);

    const sides = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position}`);
    expect(sides("84=20\n44=5\nລວມ25 ເລກລ່າງ")).toEqual(["84 BOTTOM", "44 BOTTOM"]);
    expect(sides("84=20\n44=5\nรวม 25 เลขล่าง")).toEqual(["84 BOTTOM", "44 BOTTOM"]);
    // ไม่บอกฝั่ง → บนตามเดิม · เลข 3 ตัวลงล่างไม่ได้ → รอตรวจ
    expect(sides("84=20\n44=5\n25.000")).toEqual(["84 TOP", "44 TOP"]);
    expect(parseTicket("84=20\n144=5\n25.000 ເລກລ່າງ").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
  });

  test("เลขไม่มียอดทั้งโพย + ยอดรวม = หารยอดรวมเท่ากันทุกเลข", () => {
    const ticket = parseTicket(["00", "20", "60", "40", "80", "06", "46", "86", "39", "79", "20,000"].join("\n"));
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(10);
    expect(ticket.bets.every((b) => b.amount === 2000 && b.position === "TOP")).toBe(true);
    expect(ticket.declaredTotal).toBe(20);
    expect(ticket.typedTotal).toBe(20);
  });

  test("บรรทัดฝั่ง+ยอดใต้เลข มีชื่อลูกค้าต่อท้าย (16 / บนล่าง20฿แม่นก)", () => {
    for (const text of ["16\nบนล่าง20฿แม่นก", "16\nบนล่าง20฿ แม่นก", "16=บนล่าง20฿แม่นก", "16=บนล่าง20฿ แม่นก"]) {
      const ticket = parseTicket(text);
      expect([text, ticket.issues]).toEqual([text, []]);
      expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual([
        "16 TOP THB 20",
        "16 BOTTOM THB 20",
      ]);
    }
  });

  test("ยอดบน-ล่างคู่ต่อท้ายเลขโดยไม่มี = (11 51 91 ບົນ10ລ່າງ5)", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    const expected = ["11", "51", "91"].flatMap((n) => [`${n} TOP 10000`, `${n} BOTTOM 5000`]);
    for (const text of ["11 51 91 ບົນ10ລ່າງ5", "11.51.91 ບົນ10 ລ່າງ5", "11 51 91 ບົນ10/ລ່າງ5", "11 51 91ບົນ10ລ່າງ5"]) {
      expect([text, parseTicket(text).issues]).toEqual([text, []]);
      expect(brief(text)).toEqual(expected);
    }
    const ticket = parseTicket("11 51 91 ບົນ10ລ່າງ5\n12 52 92 23 63ໂຕ5ບົນລ່າງ\n051 011 091ໂຕ5ລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(19);
  });

  test("เลขไม่มียอดท้ายโพย = ใช้ยอดของบรรทัดด้านบน (030-30บาท / 070 / 530 / 570)", () => {
    const ticket = parseTicket("30-50บาท\n70\n030-30บาท\n070\n530\n570");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.currency} ${b.amount}`)).toEqual(
      expect.arrayContaining(["070 THB 30", "530 THB 30", "570 THB 30"]),
    );
  });

  test("วงเล็บครอบบรรทัดยอดรวม = ยอดรวมปกติ ((ລວມບົນ2.100ກີບ))", () => {
    const ticket = parseTicket("03=700\n06=700\n09=700\nເລກລາວ\n(ລວມບົນ2.100ກີບ)");
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBe(2100);
    expect(ticket.typedTotal).toBe(2100);
    expect(parseTicket("32=10\n72=10\n[ລວມ20]").issues).toEqual([]);
    expect(parseTicket("32=10\n(ລວມ30)").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("ກ ตัวเดียวท้ายยอด = ກີບ (676/76/75/77/ຮ20ກ)", () => {
    for (const text of ["676/76/75/77/ຮ20ກ", "676/76/75/77=20ກ"]) {
      const ticket = parseTicket(text);
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual(
        ["676", "76", "75", "77"].map((n) => `${n} TOP LAK 20000`),
      );
    }
  });

  test("โพยบรรทัดละ เลข:ยอด ที่บางบรรทัดพิมพ์ ' แทน : (48'12 = 48:12)", () => {
    const ticket = parseTicket("08:13\n48'12\n88:13\n09:13\n52’12");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(
      ["08 13000", "48 12000", "88 13000", "09 13000", "52 12000"],
    );
    // ไม่มีบรรทัด เลข:ยอด ให้เทียบ → ' ยังเป็นตัวคั่นเลขเหมือนเดิม
    expect(parseTicket("19'59\n=5").bets.map((b) => b.number)).toEqual(["19", "59"]);
  });

  test("จุดกลาง / bullet คั่นเลข: 916•956•996=20 = 916.956.996=20", () => {
    const ticket = parseTicket("02-16-56-96=20\n916•956•996=20\n006=20");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(
      ["02", "16", "56", "96", "916", "956", "996", "006"].map((n) => `${n} 20000`),
    );
    expect(parseTicket("916·956∙996=20").bets.map((b) => b.number)).toEqual(["916", "956", "996"]);
  });

  test("ยอดรวมกีบหารแล้วไม่ลงหลักพันเต็ม (ລວມ28000 / 8 เลข = 3,500) → ไม่เดายอด ส่งให้คนตรวจ", () => {
    const ticket = parseTicket(["28", "68", "00", "20", "50", "06", "96", "86", "ລວມ28000"].join("\n"));
    expect(ticket.bets.some((b) => b.amount === 3500)).toBe(false);
    expect(ticket.needsReview).toBe(true);
    expect(ticket.declaredTotal).toBe(28);
  });

  test("ชื่อ + ตัวเลขเปล่า ๆ บรรทัดสุดท้าย = ชื่อลูกค้า + ยอดรวม", () => {
    const ticket = parseTicket("32.72.30.70=50*2\nຫລັກ9=25\nປານ 308");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toContain("ປານ");
    expect(ticket.declaredTotal).toBe(308);
    expect(ticket.typedTotal).toBe(308);
    expect(parseTicket("32=10\nປານ 20").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("ฝั่งเปล่า ๆ ท้ายโพย (ใต้ ລວມ / เว้นบรรทัด) = ฝั่งของรายการด้านบน", () => {
    const ticket = parseTicket("11=20\n51=20\n91=20\nລວມ120000\n\nບົນ-ລ່າງ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position}`)).toEqual(["11 TOP", "11 BOTTOM", "51 TOP", "51 BOTTOM", "91 TOP", "91 BOTTOM"]);
    expect(ticket.typedTotal).toBe(120);

    const sides = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position}`);
    expect(sides("84=20\n44=5\nລວມ25\nລ່າງ")).toEqual(["84 BOTTOM", "44 BOTTOM"]);
    expect(sides("84=20\n44=5\n\nລ່າງ")).toEqual(["84 BOTTOM", "44 BOTTOM"]);
    // เว้นบรรทัดแล้วมีเลขด้านล่าง = หัวฝั่งของบรรทัดด้านล่างตามเดิม
    expect(sides("84=20\nລວມ20\n\nລ່າງ\n44=5")).toEqual(["84 TOP", "44 BOTTOM"]);
  });

  test("14.000ບົນ / ລ 14.000ບົນ / ລວມ 14.000ບົນ / 14.000 = ยอดรวม (ลาว + ไทย)", () => {
    const body = "2/10/26🇱🇦\n28=5\n68=5\n028=2\n068=2\n";
    for (const tail of ["14.000ບົນ", "ລວມ 14.000ບົນ", "ລ 14.000ບົນ", "14.000", "14,000", "รวม 14.000บน", "ล 14.000บน", "ล14"]) {
      const ticket = parseTicket(body + tail);
      expect(ticket.issues).toEqual([]);
      expect(ticket.notes).toEqual(["2/10/26🇱🇦"]);
      expect(ticket.declaredTotal).toBe(14);
      expect(ticket.typedTotal).toBe(14);
    }
    // ยอดเงินกีบไม่มีหลักร้อย → เลข 3 ตัวสองตัวที่ดูเหมือนหลักพัน (506.546 / 500.600) ไม่ใช่ยอดรวม
    expect(parseTicket("506.546\n586=1").declaredTotal).toBeNull();
    const pair = parseTicket("500.600\n700=1", { lakMultiplier: 1 });
    expect(pair.declaredTotal).toBeNull();
    expect(pair.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["500 1", "600 1", "700 1"]);
    // 500.000 = ยอดรวม · ยอดแบบย่อที่มีหลักร้อยต้องมี ລວມ นำหน้า
    expect(parseTicket("32=250\n72=250\n500.000").declaredTotal).toBe(500);
    expect(parseTicket("32=1000*800\nລວມ1.800").declaredTotal).toBe(1800);
  });

  test("ລ120 (ລ หน้ายอดเปล่า ๆ) = ยอดรวม ไม่ใช่ล่าง", () => {
    const ticket = parseTicket("32=50\n72=50\n372=10\n332=10\nລ120", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.every((b) => b.position === "TOP")).toBe(true);
    expect(ticket.declaredTotal).toBe(120);
    expect(ticket.typedTotal).toBe(120);
    // ລ หลังยอด / บรรทัด ລ เปล่า ๆ ยังเป็นล่าง
    expect(parseTicket("30=100ລ").bets.map((b) => b.position)).toEqual(["BOTTOM"]);
    expect(parseTicket("32 72=10\nລ").bets.map((b) => b.position)).toEqual(["BOTTOM", "BOTTOM"]);
  });

  test("=15/ລາວ = ยอดรวมหวยลาว 15 · เลขที่ไม่มียอดได้ยอดของบรรทัดล่าง", () => {
    const ticket = parseTicket("06 =5\n46\n86 =5\n=15/ລາວ", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["06 5", "46 5", "86 5"]);
    expect(ticket.declaredTotal).toBe(15);
    expect(ticket.typedTotal).toBe(15);
    expect(parseTicket("32=15\n=15 ລາວ", { lakMultiplier: 1 }).declaredTotal).toBe(15);
  });

  test("ยอดรวม 1,000–9,999 กำกวม → เลือกแบบที่ตรงกับยอดที่คิดได้ (9.000 กีบเต็ม หรือ 1.800 แบบย่อ)", () => {
    for (const text of ["06=3\n46=3\n86=3\n___\n9.000", "06=3\n46=3\n86=3\nລວມ9.000"]) {
      const ticket = parseTicket(text);
      expect(ticket.issues).toEqual([]);
      expect(ticket.declaredTotal).toBe(9);
      expect(ticket.typedTotal).toBe(9);
    }
    expect(parseTicket("24;64;28;68;25;65;26;66;36;76;34;74=100*50\nລວມ1.800").issues).toEqual([]);
    // ไม่ตรงทั้งสองแบบ → ยังเตือน
    expect(parseTicket("06=3\n46=3\n86=3\nລວມ8.000").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("ตัวเลขเปล่า ๆ ใต้เส้นคั่น (_____ / -----) = ยอดรวม", () => {
    const ticket = parseTicket(
      "21=7*2\n61=7*2\n22=7*2\n62=7*2\n24=9*2\n64=9*2\n124=2\n164=2\n924=2\n964=2\n12=5*2\n52=5*2\n92=5*2\n25=5*2\n65=5*2\n_____\n101.000",
    );
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["_____"]);
    expect(ticket.bets).toHaveLength(26);
    expect(ticket.declaredTotal).toBe(101);
    expect(ticket.typedTotal).toBe(101);

    expect(parseTicket("32=50\n72=50\n-----\n100").declaredTotal).toBe(100);
    // ไม่มีเส้นคั่นแต่เป็นรูปแบบหลักพันเดี่ยว ๆ → ยอดรวมเหมือนกัน · ใต้เส้นเป็นเลขหลายตัว → ไม่ใช่ยอดรวม
    expect(parseTicket("32=50\n101.000").declaredTotal).toBe(101);
    expect(parseTicket("32=50\n_____\n32 72").declaredTotal).toBeNull();
  });

  test("ฝั่งนำหน้ายอดที่สอง: 30ບົນລ່າງ10 · ບົນ30ລ່າງ10 = บน 30 ล่าง 10 (ไม่กลับข้าง)", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    const expected = ["19 TOP 30000", "19 BOTTOM 10000"];
    for (const text of ["19=30ບົນລ່າງ10", "19ໂຕ30ບົນລ່າງ10", "19=ບົນ30ລ່າງ10", "19=30ບົນ ລ່າງ10", "19=30ບົນ/10ລ່າງ"]) {
      expect([text, brief(text)]).toEqual([text, expected]);
    }
    // ไม่มียอดตามหลังฝั่งที่สอง = บนล่างยอดเดียว
    expect(brief("19=30ບົນລ່າງ")).toEqual(["19 TOP 30000", "19 BOTTOM 30000"]);
    const ticket = parseTicket("ລີ້ເລກລາວ\n19 59 99ໂຕ30ບົນລ່າງ10\n619 659 699ໂຕ10");
    expect(ticket.issues).toEqual([]);
    expect(ticket.typedTotal).toBe(150);
  });

  test("บล็อกเลขกว้างเท่ากันทุกบรรทัด + =ยอด ท้ายบล็อก = ยอดเดียวกันทั้งบล็อก (ตัวท้ายแต่ละบรรทัดเป็นเลข)", () => {
    const rows = ["55 58 52 57 50 59 53", "15 18 12 17 10 19 13", "05 08 02 07 00 09 03", "35 38 32 37 30 39 33"];
    const ticket = parseTicket([...rows, "65 68 62 67 60 69 63=1.000", "ລວມ:35.000"].join("\n"));
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(35);
    expect(ticket.bets.every((b) => b.amount === 1000 && b.position === "TOP")).toBe(true);
    expect(ticket.declaredTotal).toBe(35);
    // 3 ตัว "32 72 50" ยังเป็น เลข ยอด ({N} {A})
    const short = parseTicket("32 72 50\n24 64 11=10").bets.map((b) => `${b.number} ${b.amount}`);
    expect(short).toEqual(["32 50000", "72 50000", "24 10000", "64 10000", "11 10000"]);
  });

  test("ລວມ:1ລ້ານ / ລວມ5ແສນ = ยอดรวมเต็มจำนวน · บรรทัดอีโมจิ/ชื่อเป็นหมายเหตุ", () => {
    const ticket = parseTicket("19.59.99.32.72ຮູ200\nລວມ:1ລ້ານ\nແອ໋ມ💰✅");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["ແອ໋ມ💰✅"]);
    expect(ticket.bets).toHaveLength(5);
    expect(ticket.bets.every((b) => b.amount === 200_000)).toBe(true);
    expect(ticket.declaredTotal).toBe(1000);
    expect(ticket.typedTotal).toBe(1000);

    expect(parseTicket("32=250\n72=250\nລວມ 5ແສນ").issues).toEqual([]);
    expect(parseTicket("32=750\n72=750\nລວມ1.5ລ້ານ").issues).toEqual([]);
    // ยอดย่อ 3 หลัก + ແສນ = บอกว่าอยู่หลักแสน: ລວມ_200ແສນ = 200,000 (ไม่ใช่ 20 ล้าน) · 15ແສນ ยังเป็น 1.5 ล้าน
    const lakh = parseTicket("32_30\n72_30\n24_70\n64_70\nລວມ_200ແສນ");
    expect(lakh.declaredTotal).toBe(200);
    expect(lakh.issues).toEqual([]);
    expect(parseTicket("32=750\n72=750\nລວມ15ແສນ").issues).toEqual([]);
    // ໝື່ນ / ຕື້ · ລວມ20ໝື່ນ = 20,000 หรือ 200,000 — เลือกแบบที่ตรงกับยอดที่คิดได้
    expect(parseTicket("32=10\n72=10\nລວມ20ໝື່ນ").issues).toEqual([]);
    expect(parseTicket("32=100\n72=100\nລວມ20ໝື່ນ").issues).toEqual([]);
    expect(parseTicket("32=500000\n72=500000\nລວມ1ລ້ານ").declaredTotal).toBe(1000);
    expect(parseTicket("32=10\nລວມ1ຕື້").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
    // ยอดรวมไม่ตรงยังเตือนเหมือนเดิม
    expect(parseTicket("32=100\nລວມ1ລ້ານ").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("ໃສ່ຫລັກ5ໂຕ10 = ຫລັກ5ໂຕ10 (เลข 2 ตัวด้านบน + เลข 3 ตัวหลักร้อย 5)", () => {
    const expected = [
      "08 10", "48 10", "88 10", "15 10", "55 10", "95 10",
      "508 10", "548 10", "588 10", "515 10", "555 10", "595 10",
    ];
    for (const text of ["08,48,88,15,55,95:10\nໃສ່ຫລັກ5ໂຕ10", "08,48,88,15,55,95:10 ໃສ່ຫລັກ5ໂຕ10", "08,48,88,15,55,95:10\nใส่หลัก5ตัว10"]) {
      const ticket = parseTicket(text, { lakMultiplier: 1 });
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(expected);
    }
  });

  test("ຫລັກ ต่อท้ายบรรทัดเดียวกับรายการ → อ่านเหมือนขึ้นบรรทัดใหม่", () => {
    const ticket = parseTicket("16.56.96 .10.50.90.26.66.40.80=10₭ ຫລັກ 8=2₭", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    const brief = ticket.bets.map((b) => `${b.number} ${b.amount}`);
    expect(brief.slice(0, 10)).toEqual(
      ["16 10", "56 10", "96 10", "10 10", "50 10", "90 10", "26 10", "66 10", "40 10", "80 10"],
    );
    expect(brief.slice(10)).toEqual(
      ["816 2", "856 2", "896 2", "810 2", "850 2", "890 2", "826 2", "866 2", "840 2", "880 2"],
    );
    expect(ticket.bets.every((b) => b.line === 1 && b.position === "TOP" && b.currency === "LAK")).toBe(true);
    expect(ticket.typedTotal).toBe(10 * 10 + 10 * 2);
  });

  test("ພັນ / ພ ท้ายยอด = หลักพันกีบ ไม่มีผลกับรายการ (ไม่ต้องมีเงื่อนไขอ่านโพย)", () => {
    const ticket = parseTicket("633.336=30ພັນ\n33.36=50*20ພ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual([
      "633 TOP LAK 30000", "336 TOP LAK 30000",
      "33 TOP LAK 50000", "33 BOTTOM LAK 20000", "36 TOP LAK 50000", "36 BOTTOM LAK 20000",
    ]);
    expect(parseTicket("33=20พัน").issues).toEqual([]);
  });

  test("ยอดเขียนเป็นคำ + ພັນ / พัน (ໂຕສອງພັນ = เลขละ 2,000)", () => {
    const ticket = parseTicket("39.79.09.49.89.01.41.81.05.45.85 12.52.92ໂຕສອງພັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(14);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 2000)).toBe(true);

    const amount = (text: string) => parseTicket(text).bets.map((b) => b.amount);
    expect(amount("32=ສິບຫ້າພັນ")).toEqual([15000]);
    expect(amount("32 ໂຕຊາວພັນບລ")).toEqual([20000, 20000]);
    expect(amount("32=ຊາວເອັດພັນ")).toEqual([21000]);
    expect(amount("32=ห้าพัน")).toEqual([5000]);
    expect(amount("32=สามสิบพัน")).toEqual([30000]);
    // ไม่มี ພັນ ตามหลัง และไม่อยู่หลัง ໂຕ / = → ไม่แปลง (ชื่อคน)
    expect(parseTicket("ແມ່ສອງ\n32=5").notes).toEqual(["ແມ່ສອງ"]);
  });

  test("คำทักทาย/ซื้อเลขหน้าเลข · ยอดเป็นคำหลัง ໂຕລະ (ສບດຊື້ເລກ807;07:ໂຕລະຫ້າສີບ)", () => {
    const ticket = parseTicket("ສບດຊື້ເລກ807;07:ໂຕລະຫ້າສີບ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(["807 TOP 50000", "07 TOP 50000"]);

    const amount = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(amount("ซื้อเลข 32=ห้าสิบ")).toEqual(["32 TOP 50000"]);
    expect(amount("ເລກ 32 72 ໂຕລະສິບບລ")).toEqual(["32 TOP 10000", "32 BOTTOM 10000", "72 TOP 10000", "72 BOTTOM 10000"]);
  });

  test("บรรทัดลงท้ายด้วยขีด = เขียนต่อบรรทัดล่าง · หัวโพยมีคำ + วันที่ปี 2 หลักเป็นหมายเหตุ", () => {
    const text = (total: number) =>
      `ຊື້ເລກລາວມື້ນີ້ແດ່02/10/26\n02-04-06-08-20-22-\n24-26-40-42-46-48-\n62-64-66-68-80-82-\n84-86-90-92-94-96-\n98-30-32-34-36-38-\n70-72-74-76-78= 8\nລວມ = ${total}`;
    const ticket = parseTicket(text(280), { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["ຊື້ເລກລາວມື້ນີ້ແດ່02/10/26"]);
    expect(ticket.bets).toHaveLength(35);
    expect(ticket.bets.every((b) => b.amount === 8 && b.position === "TOP")).toBe(true);
    expect(ticket.bets[0]).toMatchObject({ number: "02", line: 2 });
    expect(ticket.typedTotal).toBe(280);
    // 35 เลข × 8 = 280 — ลูกค้าแจ้ง 288 ยังเตือนยอดไม่ตรง
    expect(parseTicket(text(288), { lakMultiplier: 1 }).issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("สกุลเงินต่อท้ายทั้งยอดบนและล่าง (20ບາດ×20ບາດ)", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`);
    expect(brief("11.77.99=20ບາດ×20ບາດ")).toEqual([
      "11 TOP THB 20", "11 BOTTOM THB 20", "77 TOP THB 20", "77 BOTTOM THB 20", "99 TOP THB 20", "99 BOTTOM THB 20",
    ]);
    expect(brief("32=20ບາດ×10")).toEqual(["32 TOP THB 20", "32 BOTTOM THB 10"]);
    expect(brief("32=20ພັນ*10ພັນ")).toEqual(["32 TOP LAK 20000", "32 BOTTOM LAK 10000"]);
    expect(parseTicket("11.77.99=20ບາດ×20ບາດ").issues).toEqual([]);
  });

  test("วงเล็บคั่นระหว่างเลข (826)866=10)", () => {
    const brief = (text: string) => parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.amount}`);
    expect(brief("826)866=10")).toEqual(["826 10", "866 10"]);
    expect(brief("(826)(866)=10")).toEqual(["826 10", "866 10"]);
    expect(parseTicket("826)866=10").issues).toEqual([]);
  });

  test("(ບລ) ในวงเล็บ = บนล่าง", () => {
    const brief = (text: string) =>
      parseNative(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position}`);
    const both = ["32 TOP", "32 BOTTOM", "72 TOP", "72 BOTTOM"];
    expect(brief("32 72=10 (ບລ)")).toEqual(both);
    expect(brief("32 72 ໂຕ10(ບລ)")).toEqual(both);
    expect(brief("32=10\n72=10\n(ບລ)")).toEqual(both);
    expect(brief("(ບລ) ຮູ10\n32 72")).toEqual(both);
    expect(brief("32=10[ລ່າງ]")).toEqual(["32 BOTTOM"]);
    expect(parseNative("32=10(ບລ)").issues).toEqual([]);
  });

  test("ລ່າງບົນ / ล่างบน (สลับลำดับ) = บนล่าง", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("32-72=3ພັນລ່າງບົນລາວ")).toEqual(["32 TOP 3000", "32 BOTTOM 3000", "72 TOP 3000", "72 BOTTOM 3000"]);
    expect(brief("32=3ล่างบน")).toEqual(["32 TOP 3000", "32 BOTTOM 3000"]);
    const ticket = parseTicket("17-57-97-30-70-08-48-88-07-47-87-30-78-38=3ພັນລ່າງບົນລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(28);
  });

  test("30ບົນ/20ລ່າງ = บน × ล่าง · ລບ = บนล่าง · ชื่อติดยอด (5ຂົນ)", () => {
    const brief = (text: string) =>
      parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("52.53=30ບົນ/20ລ່າງ\nລາວ")).toEqual(["52 TOP 30", "52 BOTTOM 20", "53 TOP 30", "53 BOTTOM 20"]);
    expect(brief("32=20ລ່າງ 30ບົນ")).toEqual(["32 TOP 30", "32 BOTTOM 20"]);
    expect(brief("20 23=5ລບ")).toEqual(["20 TOP 5", "20 BOTTOM 5", "23 TOP 5", "23 BOTTOM 5"]);
    expect(brief("03,43,83,30,70 ,00,20,60=5ຂົນ")).toEqual(
      ["03", "43", "83", "30", "70", "00", "20", "60"].map((n) => `${n} TOP 5`),
    );
    expect(brief("24 64=5ແມ່")).toEqual(["24 TOP 5", "64 TOP 5"]);
    // ฝั่งเปล่า ๆ + ยอดรวมในบรรทัดเดียว: ฝั่งใช้กับบรรทัดด้านบน (เลข 3 ตัวลงบนอย่างเดียว) · ລວມ = ยอดรวม
    const sided = parseTicket("11-51-91=5ພັນ\n10-50=5ພັນ\n132-172=5ພັນ\nລ່າງບົນ ລວມ60", { lakMultiplier: 1 });
    expect(sided.issues).toEqual([]);
    expect(sided.declaredTotal).toBe(60);
    expect(sided.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual([
      ...["11", "51", "91", "10", "50"].flatMap((n) => [`${n} TOP 5`, `${n} BOTTOM 5`]),
      "132 TOP 5",
      "172 TOP 5",
    ]);
    // โพยเขียน เลข-ยอด ทีละบรรทัด → เลข.ยอด.ยอด = ยอดรวมกัน (ไม่ใช่บนล่าง / ไม่ใช่วันที่)
    expect(brief("97-20\n23.5\n11.5.50\n51-5-25\n91.3.25\n56.5")).toEqual(
      ["97 TOP 20", "23 TOP 5", "11 TOP 55", "51 TOP 30", "91 TOP 28", "56 TOP 5"],
    );
    // หลายชุดในบรรทัดเดียว คั่นด้วย / หลังยอด
    expect(brief("30.70=20×30/29.69.05=10")).toEqual(
      ["30 TOP 20", "30 BOTTOM 30", "70 TOP 20", "70 BOTTOM 30", "29 TOP 10", "69 TOP 10", "05 TOP 10"],
    );
    // เลขคั่นด้วย ; ล้วน (3 ตัวขึ้นไป) ไม่มียอด + บรรทัด Hu 20 = เลขละ 20
    expect(brief("10;50;90;210;250;290\nHu 20")).toEqual(["10", "50", "90", "210", "250", "290"].map((n) => `${n} TOP 20`));
    // ປ້ອງ (ไม้โท) = ປ່ອງ
    expect(brief("08,48,88\nປ້ອງ 20 ບົນລ່າງ")).toEqual(["08", "48", "88"].flatMap((n) => [`${n} TOP 20`, `${n} BOTTOM 20`]));
    // ຮ = ຮູ (เลขละ)
    expect(brief("19 59 99ຮ5*5")).toEqual(["19", "59", "99"].flatMap((n) => [`${n} TOP 5`, `${n} BOTTOM 5`]));
    // ชื่อที่มี ລ ບ แต่ไม่ใกล้คำกำกับ (ລອມ) ยังตัดเป็นชื่อได้
    expect(brief("05/45/85/06/46/86ປອງ3ລອມ")).toEqual(["05", "45", "85", "06", "46", "86"].map((n) => `${n} TOP 3`));
    // สกุลเงิน / ฝั่ง + ชื่อติดกันทั้งคำ ("฿เกด")
    const named = parseTicket("02.42.82=40฿เกด");
    expect(named.issues).toEqual([]);
    expect(named.bets.map((b) => `${b.number} ${b.position} ${b.amount} ${b.currency}`)).toEqual(
      ["02", "42", "82"].map((n) => `${n} TOP 40 THB`),
    );
    expect(brief("32=10ລ່າງສົມ")).toEqual(["32 BOTTOM 10"]);
    // ฝั่งซ้ำ / คำกำกับพิมพ์ผิด (มี ບ ລ) / อักษรอังกฤษติดยอด → ยังรอตรวจ
    for (const text of ["32=30ບົນ/20ບົນ", "32=5ບນ", "32=5abc"]) {
      expect([text, parseTicket(text).issues.map((i) => i.code)]).toEqual([text, ["UNREADABLE"]]);
    }
  });

  test("ชื่อติดยอดหลัง ໂຕ (ໂຕ200แสม) · 2ແສນ = 200,000 · หน่วยเงินไม่ถูกตัดเป็นชื่อ", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("16.56.96โต200แสม")).toEqual(["16 TOP 200000", "56 TOP 200000", "96 TOP 200000"]);
    expect(brief("32=2ແສນ")).toEqual(["32 TOP 200000"]);
    expect(brief("32=2 แสนบล")).toEqual(["32 TOP 200000", "32 BOTTOM 200000"]);
    // 1ລ້ານ = 1,000,000 เต็มจำนวน · บน×ล่าง · ทศนิยม
    expect(brief("33 73=1ລ້ານ")).toEqual(["33 TOP 1000000", "73 TOP 1000000"]);
    expect(brief("38 78=1ລ້ານ*1ລ້ານ")).toEqual(["38 TOP 1000000", "38 BOTTOM 1000000", "78 TOP 1000000", "78 BOTTOM 1000000"]);
    expect(brief("32=1.5ລ້ານ")).toEqual(["32 TOP 1500000"]);
    // หัวหน่วยบอกหลักของยอด: 200ແສນ = 200,000 · 20ໝື່ນ = 20,000 · 5ຮ້ອຍ / 500ຮ້ອຍ = ยอดย่อ 500 · 15ແສນ = 1.5 ล้าน
    expect(brief("16.56.96โต200แสน")).toEqual(["16 TOP 200000", "56 TOP 200000", "96 TOP 200000"]);
    expect(brief("32=20ໝື່ນ")).toEqual(["32 TOP 20000"]);
    expect(brief("32=5ຮ້ອຍ")).toEqual(["32 TOP 500000"]);
    expect(brief("32=500ຮ້ອຍ")).toEqual(["32 TOP 500000"]);
    expect(brief("32=15ແສນ")).toEqual(["32 TOP 1500000"]);
    // 200ລ້ານ ไม่ตกหลักล้าน → รอตรวจ ไม่ตัดหน่วยทิ้งเป็นชื่อ
    for (const text of ["32=200ລ້ານ"]) {
      expect([text, parseTicket(text).issues.map((i) => i.code)]).toEqual([text, ["UNREADABLE"]]);
    }
  });

  test("ບ ตัวเดียว = ບົນ · บ ไทยตัวเดียวยังกำกวม", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`);
    expect(brief("35-75-34-74=5 ບ")).toEqual(["35", "75", "34", "74"].map((n) => `${n} TOP LAK 5000`));
    expect(brief("32=5ບ")).toEqual(["32 TOP LAK 5000"]);
    expect(brief("32=5ບາດ")).toEqual(["32 TOP THB 5"]);
    expect(brief("32=5ບລ")).toEqual(["32 TOP LAK 5000", "32 BOTTOM LAK 5000"]);
    for (const text of ["32=5ບນ", "32=5บ"]) {
      expect([text, parseTicket(text).issues.map((i) => i.code)]).toEqual([text, ["UNREADABLE"]]);
    }
  });

  test("ປ່ອງລະພັນ / ໂຕລະພັນ (ไม่มีตัวเลข) = เลขละ 1 พัน", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("204\n845\n450\nປ່ອງລະພັນ")).toEqual(["204 TOP 1000", "845 TOP 1000", "450 TOP 1000"]);
    expect(brief("204 845 ໂຕລະພັນ")).toEqual(["204 TOP 1000", "845 TOP 1000"]);
    expect(brief("32\nตัวละพัน")).toEqual(["32 TOP 1000"]);
    expect(brief("32=ໂຕສອງພັນ")).toEqual(["32 TOP 2000"]);
  });

  test("' ’ ระหว่างเลข = ตัวคั่นเลข (19'59'99…โต20พัน)", () => {
    const ticket = parseTicket("19'59'99'17'57'97'06'46'86'38'78'05'45'85โต20พัน");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(14);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 20000)).toBe(true);
    expect(parseTicket("19’59’99=5").bets.map((b) => b.number)).toEqual(["19", "59", "99"]);
  });

  test("หลายชุดในบรรทัดเดียว (ໂຕยอด ติดเลขชุดใหม่ · คำกำกับเว้นวรรค) และหมายเหตุ ຄ້າງ ไม่ใช่รายการ", () => {
    const brief = (text: string) => {
      const ticket = parseTicket(text);
      expect(ticket.issues).toEqual([]);
      return ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount / 1000}`);
    };
    expect(brief("08 48 88 ໂຕ10ພັນ708 748 788 ໂຕ5")).toEqual([
      "08 TOP 10", "48 TOP 10", "88 TOP 10", "708 TOP 5", "748 TOP 5", "788 TOP 5",
    ]);
    expect(brief("06.46=20 ພັນກີບບົນລ່າງລາວ 006.046=20 ພັນກີບບົນເລກລາວ")).toEqual([
      "06 TOP 20", "06 BOTTOM 20", "46 TOP 20", "46 BOTTOM 20", "006 TOP 20", "046 TOP 20",
    ]);
    const debt = parseTicket("11.51.91.ຮູ10 ເອື້ອຍຊິມ30₭ຄ້າງ");
    expect(debt.issues).toEqual([]);
    expect(debt.bets.map((b) => `${b.number} ${b.amount / 1000}`)).toEqual(["11 10", "51 10", "91 10"]);
    expect(debt.notes).toEqual(["ເອື້ອຍຊິມ30₭ຄ້າງ"]);
  });

  test('"51=" ไม่มียอด = เลขเปล่า ใช้ยอดจากบรรทัดถัดไป (11=5 / 51= / 91=5)', () => {
    const ticket = parseTicket("11=5\n51=\n91=5\n411=3\n451=\n491=3");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount / 1000}`)).toEqual([
      "11 5", "51 5", "91 5", "411 3", "451 3", "491 3",
    ]);
  });

  test("ตัวเว้นว่างที่มองไม่เห็น (Hangul filler / braille blank / CGJ) ระหว่างเลขกับ ໂຕ ถูกตัดทิ้ง", () => {
    for (const blank of ["ㅤ", "⠀", "͏", "ᅟ", "ﾠ"]) {
      const ticket = parseTicket(`08'48'88'39'79${blank}ໂຕ100`);
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets.map((b) => b.number)).toEqual(["08", "48", "88", "39", "79"]);
    }
  });

  test("ຫັລກ = ຫລັກ · โຕ / ໂต = ໂຕ (พิมพ์สลับ/ปนอักษรไทย)", () => {
    const base = "04.44.84.02.42.82.24.64.26.66.22.62.16.56.96ໂຕ5ບົນລ່າງລາວ\n";
    for (const line of ["ຫລັກ3.5ໂຕ5ພັນ", "ຫັລກ3.5ໂຕ5ພັນ", "ຫລັກ3.5โຕ5ພັນ", "ຫລັກ3.5ໂต5ພັນ"]) {
      const ticket = parseTicket(base + line);
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets).toHaveLength(60);
      expect(ticket.bets.filter((b) => b.digits === 3).map((b) => b.number).slice(0, 3)).toEqual(["304", "344", "384"]);
    }
  });

  test("=15.000 บรรทัดท้ายที่ไม่มีเลขรอยอด = ยอดรวม", () => {
    const ticket = parseTicket("09=5\n49\n89=5\n=15.000");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount / 1000}`)).toEqual(["09 5", "49 5", "89 5"]);
    expect(ticket.declaredTotal).toBe(15);
    // มีเลขรอยอด = ยอดเลขละ (ตามเดิม)
    expect(parseTicket("12\n=15.000").bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["12 15000"]);
    // ไม่คั่นหลักพัน: =135000 = ยอดรวม 135
    const plain = parseTicket(
      "ລາວ\n\n09/49/89=5\n12/52/92.5\n00/20/60=5\n39/79/38/78=5\n06/46/86=10\n08/48/88=5\n01/41/81/30/70=5\n\n=135000",
    );
    expect(plain.issues).toEqual([]);
    expect(plain.declaredTotal).toBe(135);
    expect(plain.typedTotal).toBe(135);
  });

  test("ຈັບຫລັກ8ນຳ = เติมหลัก 8 และแทงเลขฐานด้วย · ยอดจากบรรทัด ໂຕ10 ด้านล่าง", () => {
    const ticket = parseTicket("14\n54\n94\n18\n58\n98\nຈັບຫລັກ8ນຳ\nໂຕ10");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount / 1000}`)).toEqual(
      ["14", "54", "94", "18", "58", "98", "814", "854", "894", "818", "858", "898"].map((n) => `${n} 10`),
    );
    expect(ticket.bets.every((b) => b.position === "TOP")).toBe(true);
    // ไม่มี ນຳ = เลข 3 ตัวอย่างเดียว (ตามเดิม)
    expect(parseTicket("14\n54\nຈັບຫລັກ8\nໂຕ10").bets.map((b) => b.number)).toEqual(["814", "854"]);
  });

  test("ລາວໂຕ2ພັນ ใต้เลขที่ไม่มียอด = ยอดเลขละ ไม่ใช่ยอดรวม", () => {
    const ticket = parseTicket("129\n169\n272\n232\n29\n69\n32\n72\nລາວໂຕ2ພັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBeNull();
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount / 1000}`)).toEqual(
      ["129", "169", "272", "232", "29", "69", "32", "72"].map((n) => `${n} TOP 2`),
    );
  });

  test("to = ໂຕ (32 to50 · 32 72 To 20 · 32=to5)", () => {
    const brief = (text: string) => {
      const ticket = parseTicket(text);
      expect(ticket.issues).toEqual([]);
      return ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount / 1000}`);
    };
    expect(brief("32 to50")).toEqual(["32 TOP 50"]);
    expect(brief("32 72 To 20")).toEqual(["32 TOP 20", "72 TOP 20"]);
    expect(brief("32=to5")).toEqual(["32 TOP 5"]);
    expect(brief("32\n72\nto10")).toEqual(["32 TOP 10", "72 TOP 10"]);
  });

  test("ກິບ = ກີບ · ບົນລ່າງ ใต้ ຫລັກ ใช้กับเลข 2 ตัวด้านบนด้วย (07-47=100ກິບ / ຫລັກ4-5=30ກິບ / ບົນລ່າງລາວ)", () => {
    const ticket = parseTicket("07-47=100ກິບ\nຫລັກ4-5=30ກິບ\nບົນລ່າງລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount / 1000}`)).toEqual([
      "07 TOP 100", "07 BOTTOM 100", "47 TOP 100", "47 BOTTOM 100",
      "407 TOP 30", "447 TOP 30", "507 TOP 30", "547 TOP 30",
    ]);
  });

  test("หลายรายการ เลข-ยอด. คั่นด้วย / ในบรรทัดเดียว (528-3./ 628-3./ · 21-5×5. /61-5×5.)", () => {
    const ticket = parseTicket("28-5×5./\n528-3./ 628-3./ 521-2./ 561-2/\n621-2. /661-2./ 721-2. /761-2./\n21-5×5. /61-5×5.");
    expect(ticket.issues).toEqual([]);
    const brief = ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount / 1000}`);
    expect(brief).toEqual([
      "28 TOP 5", "28 BOTTOM 5",
      "528 TOP 3", "628 TOP 3", "521 TOP 2", "561 TOP 2",
      "621 TOP 2", "661 TOP 2", "721 TOP 2", "761 TOP 2",
      "21 TOP 5", "21 BOTTOM 5", "61 TOP 5", "61 BOTTOM 5",
    ]);
  });

  test('" ระหว่างเลข = ตัวคั่นเลข (032"072"932"972"532"572=50)', () => {
    const ticket = parseTicket('032"072"932"972"532"572=50');
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => b.number)).toEqual(["032", "072", "932", "972", "532", "572"]);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 50000)).toBe(true);
    expect(parseTicket("19“59”99=5").bets.map((b) => b.number)).toEqual(["19", "59", "99"]);
  });

  test("ตัวท้ายที่ลงท้ายด้วยคำบอกบาท = ยอด (19-99-200Bเลขบนลาว)", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`);
    expect(brief("19-99-200Bเลขบนลาว")).toEqual(["19 TOP THB 200", "99 TOP THB 200"]);
    expect(brief("19-99-200฿")).toEqual(["19 TOP THB 200", "99 TOP THB 200"]);
  });

  test("ชื่อ + : นำหน้ายอดรวม (Jo: 70.000k)", () => {
    const ticket = parseTicket("32. 72= 25.000\n\n432. 472=10.000\nJo: 70.000k");
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBe(70);
    expect(parseTicket("32=5\nJo: 80.000").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
    // ໂຕ: = ยอดเลขละ ไม่ใช่ชื่อ
    const each = parseTicket("24 64\nໂຕ:10.000");
    expect(each.declaredTotal).toBeNull();
    expect(each.bets.map((b) => `${b.number} ${b.amount}`)).toEqual(["24 10000", "64 10000"]);
  });

  test("ลวม (ລວມ พิมพ์ด้วยตัวอักษรไทย) = ยอดรวม", () => {
    const ticket = parseTicket("11.51.91.12.52.92.77.37=3\n32.72.28.68=3\nบน 🇱🇦\nลวม36.000");
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBe(36);
    expect(ticket.bets).toHaveLength(12);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 3000)).toBe(true);
    expect(parseTicket("32=3\nลวม5.000").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("ยอดรวมท้ายบรรทัดรายการ (24.64=5x10.     ລາວ/90) แยกเป็นยอดรวม", () => {
    const ticket = parseTicket("39.79.979=20\n24.64=5x10.     ລາວ/90");
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBe(90);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual([
      "39 TOP 20000", "79 TOP 20000", "979 TOP 20000",
      "24 TOP 5000", "24 BOTTOM 10000", "64 TOP 5000", "64 BOTTOM 10000",
    ]);
    expect(parseTicket("32=10 ລວມ20").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
    // ລາວ ท้ายยอดที่ไม่มีเลขตาม = คำกำกับ ไม่ใช่ยอดรวม
    expect(parseTicket("32=10 ລາວ").declaredTotal).toBeNull();
  });

  test("ประโยคนำที่ลงท้ายด้วย ຊື້ / ເລກ หน้าเลขแรก ไม่มีผล", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);
    expect(brief("ເຮົາຢາກຊື້ເລກ 14 54 94 ໂຕ 10ພັນ")).toEqual(["14 TOP 10000", "54 TOP 10000", "94 TOP 10000"]);
    expect(brief("อยากซื้อ 32=5")).toEqual(["32 TOP 5000"]);
  });

  test("b = บาท (01=200*100b) — ไม่ต้องมีเงื่อนไขอ่านโพย", () => {
    const text = "01=200*100b\n41=200*100b\n81=200*100b\n101=100b\n141=100b\n181=100b";
    const expected = [
      "01 TOP THB 200", "01 BOTTOM THB 100", "41 TOP THB 200", "41 BOTTOM THB 100",
      "81 TOP THB 200", "81 BOTTOM THB 100", "101 TOP THB 100", "141 TOP THB 100", "181 TOP THB 100",
    ];
    const brief = (ticket: ReturnType<typeof parseTicket>) =>
      ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`);
    // ไม่มีเงื่อนไข / มีเงื่อนไข {N}={A}b ของแม่หวย (ใช้ไม่ได้กับ บน*ล่าง) → ผลเหมือนกัน
    for (const rules of [[], [{ kind: "PATTERN" as const, find: "{N}={A}b", replace: "{N}={A}บาท" }]]) {
      const ticket = parseTicket(text, { rules });
      expect(ticket.issues).toEqual([]);
      expect(brief(ticket)).toEqual(expected);
    }
    expect(brief(parseTicket("32=100baht"))).toEqual(["32 TOP THB 100"]);
    expect(brief(parseTicket("32 72 5b"))).toEqual(["32 TOP THB 5", "72 TOP THB 5"]);
  });

  test("k = พัน (ໂຕ5kບລ = บนล่าง เลขละ 5,000)", () => {
    const ticket = parseTicket("14/54/94/18/58/98\n11/51/91/12/52/92\nໂຕ5kບລ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(24);
    expect(ticket.bets.every((b) => b.amount === 5000 && b.currency === "LAK")).toBe(true);
    expect(ticket.bets.slice(0, 2).map((b) => `${b.number} ${b.position} @${b.line}`)).toEqual(["14 TOP @1", "14 BOTTOM @1"]);

    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.currency} ${b.amount}`);
    expect(brief("32=5k")).toEqual(["32 LAK 5000"]);
    expect(brief("32=5kip")).toEqual(["32 LAK 5000"]);
    expect(brief("32 72 5K")).toEqual(["32 LAK 5000", "72 LAK 5000"]);
  });

  test("ตัวท้ายที่มี ພັນ / ພ / พัน / พ = ยอด แม้คั่นด้วย _ เหมือนเลข (32_72_29_69_5ພັນ)", () => {
    for (const word of ["ພັນ", "ພ", "พัน", "พ"]) {
      const ticket = parseTicket(`32_72_29_69_5${word}`);
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(
        ["32 TOP 5000", "72 TOP 5000", "29 TOP 5000", "69 TOP 5000"],
      );
    }
    expect(parseTicket("32 72 5ພັນບລ").bets).toHaveLength(4);
    // ไม่มีคำบอกหลักพัน แต่ตัวท้ายเป็นเลขหลักเดียว → ยอด · เลข 2 หลักไม่มีคำบอกหลักพัน → ไม่เดา
    expect(parseTicket("32_72_29_69_5").issues).toEqual([]);
    expect(parseTicket("32_72_29_69_50").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
  });

  test("22_10 — เลขเดียว + ขีดล่างตัวเดียว = ยอด · บรรทัด ລ່າງ เปล่า ๆ = เลขด้านบนลงล่าง", () => {
    const brief = (text: string) =>
      parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount} @${b.line}`);
    const ticket = parseTicket("22_10\n62_10\nລ່າງ", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual([]);
    expect(ticket.typedTotal).toBe(20);
    expect(brief("22_10\n62_10\nລ່າງ")).toEqual(["22 BOTTOM 10 @1", "62 BOTTOM 10 @2"]);
    expect(brief("22_10\n62_10")).toEqual(["22 TOP 10 @1", "62 TOP 10 @2"]);
    // หลายขีดล่าง = ตัวคั่นเลขเหมือนเดิม
    expect(brief("04_44_84_=20")).toEqual(["04 TOP 20 @1", "44 TOP 20 @1", "84 TOP 20 @1"]);
    // ບລ เปล่า ๆ · เลขที่รับยอดจากด้านล่างก็เปลี่ยนฝั่งด้วย
    expect(brief("22=10\n33=5\nບລ")).toEqual(["22 TOP 10 @1", "22 BOTTOM 10 @1", "33 TOP 5 @2", "33 BOTTOM 5 @2"]);
    expect(brief("09\n49=20\nລ່າງ")).toEqual(["09 BOTTOM 20 @1", "49 BOTTOM 20 @2"]);
  });

  test("ລ່າງ เว้นบรรทัดจากด้านบน = หัวฝั่งของรายการด้านล่าง", () => {
    const ticket = parseTicket("39=10\n79=10\n639=5\n679=5\n\n\nລ່າງ\n32=5\n72=5\n39=5\n79=5", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["ລ່າງ"]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual([
      "39 TOP 10", "79 TOP 10", "639 TOP 5", "679 TOP 5",
      "32 BOTTOM 5", "72 BOTTOM 5", "39 BOTTOM 5", "79 BOTTOM 5",
    ]);
    // บรรทัดแรกเป็นหัวฝั่ง · บรรทัดที่ระบุฝั่งเองใช้ฝั่งของตัวเอง
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position}`);
    expect(brief("ລ່າງ\n32=5\n33=5ບົນ")).toEqual(["32 BOTTOM", "33 TOP"]);
    // ติดใต้รายการ (ไม่เว้นบรรทัด) → ยังเปลี่ยนฝั่งของด้านบนเหมือนเดิม
    expect(brief("22_10\n62_10\nລ່າງ")).toEqual(["22 BOTTOM", "62 BOTTOM"]);
  });

  test("บรรทัด ລ່າງ เปล่า ๆ — บรรทัดด้านบนระบุฝั่งแล้ว = หมายเหตุ · เลข 3 ตัวลงล่างไม่ได้ = รอตรวจ", () => {
    const marked = parseTicket("22=10\n62=10ບລ\nລ່າງ");
    expect(marked.issues).toEqual([]);
    expect(marked.notes).toEqual(["ລ່າງ"]);
    expect(parseTicket("123=5\nລ່າງ").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
    expect(parseTicket("ລ່າງ").notes).toEqual(["ລ່າງ"]);
  });

  test("92ປ່ອງ10 / 991ປ່ອງ2 — เลขด้านบนที่ไม่มียอดได้ยอดของบรรทัดล่าง แยกเป็นชุด ๆ", () => {
    const ticket = parseTicket(
      "11\n51\n91\n12\n52\n92ປ່ອງ10\n511\n591\n551\n911\n951\n512\n592\n552\n991ປ່ອງ2",
      { lakMultiplier: 1 },
    );
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual([
      "11 10", "51 10", "91 10", "12 10", "52 10", "92 10",
      "511 2", "591 2", "551 2", "911 2", "951 2", "512 2", "592 2", "552 2", "991 2",
    ]);
    expect(ticket.typedTotal).toBe(6 * 10 + 9 * 2);
    expect(parseTicket("33 ຮູລະ5\n73ປ່ອງ 5").issues).toEqual([]);
  });

  test("เลขเดี่ยวไม่มียอดด้านบน + บรรทัดสุดท้าย บน×ล่าง (85=20*20) → ทุกเลขบน 20 ล่าง 20", () => {
    const ticket = parseTicket("55\n11\n56\n29\n14\n09\n89\n21\n05\n85=20*20", { lakMultiplier: 1 });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(20);
    expect(ticket.bets.slice(0, 2).map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual(["55 TOP 20", "55 BOTTOM 20"]);
    expect(ticket.bets.every((b) => b.amount === 20)).toBe(true);
    expect(ticket.typedTotal).toBe(400);
  });

  test("ປ່ອງ ที่ไม่มีเลขรอด้านบน / ยอดใช้กับเลขไม่ได้ → รอตรวจ", () => {
    const codes = (text: string) => parseTicket(text).issues.map((i) => i.code);
    expect(codes("24=5\nປ່ອງ3")).toEqual(["UNREADABLE"]);
    expect(codes("ປ່ອງ3")).toEqual(["UNREADABLE"]);
    expect(codes("24\n247\nປ່ອງ3ລ່າງ")).toEqual(["NO_AMOUNT", "NO_AMOUNT", "THREE_DIGIT_BOTTOM"]);
    expect(codes("24\nລວມ3\nປ່ອງ3")).toEqual(["NO_AMOUNT", "UNREADABLE"]);
  });

  test("บน+ล่างที่มีเลข 2 ตัวปน → เลข 3 ตัวลงบนอย่างเดียว แยกลงแถวใหม่ต่อท้าย", () => {
    const brief = (text: string) =>
      parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.position} ${b.amount}`);

    expect(brief("26.590.90=10ບລ")).toEqual([
      "26 TOP 10",
      "26 BOTTOM 10",
      "90 TOP 10",
      "90 BOTTOM 10",
      "590 TOP 10",
    ]);
    expect(brief("590.26=10*20")).toEqual(["26 TOP 10", "26 BOTTOM 20", "590 TOP 10"]);
    // ไม่มี ບລ → คงลำดับตามที่พิมพ์
    expect(brief("590.26=10")).toEqual(["590 TOP 10", "26 TOP 10"]);
    expect(parseTicket("26.66.590.10.50.90=10ບລ").issues).toEqual([]);
  });

  test("เลขที่ไม่ใช่ 2 หรือ 3 หลัก → รอตรวจ", () => {
    expect(parseTicket("5=100").issues.map((i) => i.code)).toEqual(["BAD_NUMBER"]);
    expect(parseTicket("1234=100").issues.map((i) => i.code)).toEqual(["BAD_NUMBER"]);
  });

  test("ไม่เดาบรรทัดที่กำกวม", () => {
    const codes = (text: string) => parseNative(text).issues.map((i) => i.code);
    expect(codes("788-778-678")).toEqual(["NO_AMOUNT"]);
    expect(codes("32=")).toEqual(["NO_AMOUNT"]);
    expect(codes("32=100บ")).toEqual(["UNREADABLE"]); // บ ไทยตัวเดียว: บน หรือ บาท (ບ ลาวตัวเดียว = ບົນ)
    expect(codes("32=100*100ລ່າງ")).toEqual(["UNREADABLE"]);
    expect(codes("32=100=200")).toEqual(["UNREADABLE"]);
    expect(codes("32=0")).toEqual(["UNREADABLE"]);
    expect(codes("35 50")).toEqual(["NO_AMOUNT"]); // 50 อาจเป็นเลข
  });

  test("ธง / อีโมจิ (🇱🇦 💰 ✅ ❤️) ในบรรทัดรายการถูกตัดทิ้ง · บรรทัดที่มีแต่อีโมจิเป็นหมายเหตุ", () => {
    const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position}`);
    expect(brief("32=10🇱🇦")).toEqual(["32 TOP"]);
    expect(brief("🇱🇦32=10")).toEqual(["32 TOP"]);
    expect(brief("🇱🇦 32 72=10ບລ 🇹🇭")).toEqual(["32 TOP", "32 BOTTOM", "72 TOP", "72 BOTTOM"]);
    expect(brief("32=10💰✅")).toEqual(["32 TOP"]);
    expect(brief("32=10❤️")).toEqual(["32 TOP"]);
    const flag = parseTicket("🇱🇦\n32=10\nລວມ10🇱🇦");
    expect(flag.issues).toEqual([]);
    expect(flag.notes).toEqual(["🇱🇦"]);
    expect(flag.declaredTotal).toBe(10);
  });

  test("ชื่อลูกค้าต่อท้ายยอด (052=100ກີບ ອ້າຍຊານ) ไม่นับ", () => {
    const brief = (text: string) =>
      parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`);
    expect(brief("052=100ກີບ ອ້າຍຊານ")).toEqual(["052 TOP LAK 100000"]);
    expect(brief("32=100 ອ້າຍ ຊານ")).toEqual(["32 TOP LAK 100000"]);
    expect(brief("32 72=10ບລ ແມ່ຕ້ອຍ")).toEqual(
      ["32 TOP LAK 10000", "32 BOTTOM LAK 10000", "72 TOP LAK 10000", "72 BOTTOM LAK 10000"],
    );
    // ບ ตัวเดียว = ບົນ ทั้งติดยอดและแยกเป็นคำ — ชื่อต่อท้ายยังตัดได้
    expect(brief("32=100ບ ອ້າຍ")).toEqual(["32 TOP LAK 100000"]);
    expect(brief("32=100 ບ")).toEqual(["32 TOP LAK 100000"]);
    // บ ไทยตัวเดียว (บน หรือ บาท) → ยังรอตรวจ ไม่ตัดเป็นชื่อ
    expect(parseTicket("32=100บ ອ້າຍ").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });

  test("บรรทัดวันที่ / ชื่อ + เบอร์โทร เก็บเป็นหมายเหตุ ไม่นับเป็นปัญหา", () => {
    const ticket = parseNative("03/10/2026🇱🇦\n05 45 85=50฿\n02 42 82=50฿\n20 00 60=50฿\nລວມ450฿");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["03/10/2026🇱🇦"]);
    expect(ticket.bets).toHaveLength(9);
    expect(ticket.declaredTotal).toBe(450);
    expect(ticket.typedTotal).toBe(450);

    for (const line of ["3/10/26", "03-10-2026 ນາງ ແອ໋ມ", "2026-10-03", "3.10.2026", "ແມ່ຕ້ອຍ 02055551234", "020 555 1234"]) {
      const parsed = parseNative(`${line}\n32=10`);
      expect(parsed.issues).toEqual([]);
      expect(parsed.notes).toEqual([line]);
    }
    // อาจเป็นเลขแทง → ไม่ถือเป็นวันที่
    expect(parseNative("30.10.26").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
    expect(parseNative("30/10/26=10").bets).toHaveLength(3);
  });

  test("ป3 / 88=130*120บน-ล่าง / =250บาท🅱️ → ป้ายเป็นหมายเหตุ · บนล่างซ้ำได้ · =ยอด+สกุลเงิน = ยอดรวม", () => {
    const ticket = parseTicket("ป3\n88=130*120บน-ล่าง\n=250บาท🅱️");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["ป3"]);
    expect(ticket.declaredTotal).toBe(250);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual(["88 TOP THB 130", "88 BOTTOM THB 120"]);
    // มีเลขรอยอด → =20บาท ยังเป็นยอดเลขละ
    expect(parseTicket("12\n52\n=20บาท").bets.map((b) => `${b.number} ${b.currency} ${b.amount}`)).toEqual(["12 THB 20", "52 THB 20"]);
    // ฝั่งเดียวหลัง บน×ล่าง ยังอ่านไม่ออก
    expect(parseTicket("88=130*120ล่าง").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    // คำกำกับ (ลัก3) เหนือรายการไม่ใช่ป้าย
    expect(parseTicket("ลัก3\n88=10").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });

  test("ฮู (ฮ ไทย) = ຮູ: 12- / 52- / 92- / ฮู100*50฿ → บน 100 ล่าง 50 บาท", () => {
    const ticket = parseTicket("12-\n52-\n92-\nฮู100*50฿");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.currency} ${b.amount}`)).toEqual([
      "12 TOP THB 100", "12 BOTTOM THB 50", "52 TOP THB 100", "52 BOTTOM THB 50", "92 TOP THB 100", "92 BOTTOM THB 50",
    ]);
  });

  test("วันที่ d/m/yy ท้ายโพยที่ไม่มียอดมารับ = หมายเหตุ ไม่ใช่ปัญหา (16/11/26)", () => {
    const ticket = parseTicket("688=30*30\n88=50*50\n28=20*20\nບັນລ່າງຊິ\n16/11/26\nໄທຍ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toContain("16/11/26");
    // ยังมียอดมารับด้านล่าง = เลขแทง
    expect(parseTicket("16/11/26\n=10").bets).toHaveLength(3);
    // ไม่ใช่วันที่จริง = ยังเป็นเลขไม่มียอด
    expect(parseTicket("16/31/26").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
  });

  test("วันที่มีธงชาติกำกับ (🇹🇭16/11/26🇹🇭) = หัวโพย ไม่ใช่เลขไม่มียอด", () => {
    const ticket = parseTicket("🇹🇭16/11/26🇹🇭\n28=200*200\n82=100*100\n88=250*250บาท");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["🇹🇭16/11/26🇹🇭"]);
    expect(ticket.bets).toHaveLength(6);
  });

  test("₿ / Ƀ (หน้าตาเหมือน ฿) = บาท: =1100₿ ท้ายโพย = ยอดรวมบาท", () => {
    for (const mark of ["₿", "Ƀ"]) {
      const ticket = parseTicket(`88=350*350\n\n688=200*200\n\n=900${mark}`);
      expect(ticket.issues).toEqual([]);
      expect(ticket.declaredTotal).toBe(900);
      expect(ticket.bets.map((b) => b.currency)).toEqual(["THB", "THB", "THB"]);
    }
  });

  test("บรรทัดที่ไม่มีตัวเลขเก็บเป็นหมายเหตุ ไม่นับเป็นปัญหา", () => {
    const ticket = parseTicket("ເອື້ອຍນ້ອຍ\n32=100");
    expect(ticket.notes).toEqual(["ເອື້ອຍນ້ອຍ"]);
    expect(ticket.bets).toHaveLength(1);
    expect(ticket.needsReview).toBe(false);
  });

  test("คั่นเลขด้วยขีดล่าง (มีขีดล่างค้างท้ายได้)", () => {
    const ticket = parseTicket("04_44_84_05_45_85_=20");
    expect(ticket.bets.map((b) => b.number)).toEqual(["04", "44", "84", "05", "45", "85"]);
    expect(ticket.bets.every((b) => b.amount === 20_000)).toBe(true);
  });

  test("หลายเลขคั่นด้วยช่องว่าง + ขีดตัวเดียวคั่นยอด", () => {
    const ticket = parseTicket("570 57 70 50 22 62 02 42 82-30,000");
    expect(ticket.bets).toHaveLength(9);
    expect(ticket.bets[0]).toMatchObject({ number: "570", digits: 3, position: "TOP" });
  });

  test("605-645-685 / 724-764 ไม่มียอด → ได้ยอดของบรรทัดล่าง (ทุกรูปแบบของบรรทัดยอด)", () => {
    const brief = (text: string) => parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.amount}`);
    const top = ["605 5", "645 5", "685 5", "724 5", "764 5"];
    expect(brief("605-645-685\n724-764=5")).toEqual(top);
    expect(brief("605-645-685\n724-764\nໂຕ5")).toEqual(top);
    expect(brief("605-645-685\n724-764\n26-66=5")).toEqual([...top, "26 5", "66 5"]);
    // ไม่มียอดด้านล่างเลย → รอตรวจ
    expect(parseTicket("605-645-685\n724-764").issues.map((i) => i.code)).toEqual(["NO_AMOUNT", "NO_AMOUNT"]);
  });

  test("เลขคั่นด้วย . แล้วขีดตัวเดียว = หลังขีดเป็นยอด (08.48.88-20 · 22.62-10)", () => {
    const brief = (text: string) => parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.amount} @${b.line}`);
    expect(brief("08.48.88-20")).toEqual(["08 20 @1", "48 20 @1", "88 20 @1"]);
    expect(brief("22.62-10")).toEqual(["22 10 @1", "62 10 @1"]);
    expect(brief("22.62-10\n11.51.91-5\n19.59.99-5")).toEqual([
      "22 10 @1", "62 10 @1", "11 5 @2", "51 5 @2", "91 5 @2", "19 5 @3", "59 5 @3", "99 5 @3",
    ]);
    expect(parseTicket("08.48.88-20").issues).toEqual([]);
  });

  test("โพยที่ใช้ขีดคั่นเลข →\"724-764\" เป็นเลข 2 ตัว ไม่ใช่เลข 724 ยอด 764", () => {
    const ticket = parseTicket(
      "406-446-486=1\n605-645-685\n724-764\n826-866\n310-350-390\n433-473\n619-659-699\n328-368\n931-971\n239-279\n729-769\n208-248-288=1",
    );
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(29);
    expect(ticket.bets.every((b) => b.amount === 1000 && b.position === "TOP")).toBe(true);
    expect(ticket.bets.slice(6, 8).map((b) => `${b.number} @${b.line}`)).toEqual(["724 @3", "764 @3"]);
    expect(ticket.typedTotal).toBe(29);

    // โพยทั่วไป (ไม่มีบรรทัดขีดคั่นเลข 3 ตัว) → เลข-ยอด เหมือนเดิม
    const brief = (text: string) => parseTicket(text, { lakMultiplier: 1 }).bets.map((b) => `${b.number} ${b.amount}`);
    expect(brief("35-50")).toEqual(["35 50"]);
    expect(brief("762-5")).toEqual(["762 5"]);
    // โพยขีดคั่นเลข แต่ยอดหลังขีดเป็นเลขหลักเดียว → ยังเป็นยอด
    expect(brief("605-645-685=1\n762-5")).toEqual(["605 1", "645 1", "685 1", "762 5"]);
  });

  test("ໂຕ / ตัว = เลขละ", () => {
    expect(brief(parseTicket("33 73 073 ໂຕ 20").bets)).toEqual([
      "33 TOP LAK 20000",
      "73 TOP LAK 20000",
      "073 TOP LAK 20000",
    ]);
    expect(parseTicket("33 73 ตัว 20ล่าง").bets).toHaveLength(2);
  });

  test("ยอดแทงกีบคูณเฉพาะ 1–999 · ตั้งแต่ 1,000 (หรือ 1.000) พิมพ์เต็มจำนวนแล้ว ไม่คูณ", () => {
    expect(brief(parseTicket("32=10.000\n33=10,000\n34=9999\n35=999\n36=1000\n37=5.000").bets)).toEqual([
      "32 TOP LAK 10000",
      "33 TOP LAK 10000",
      "34 TOP LAK 9999",
      "35 TOP LAK 999000",
      "36 TOP LAK 1000",
      "37 TOP LAK 5000",
    ]);
    expect(brief(parseTicket("32=20,000฿").bets)).toEqual(["32 TOP THB 20000"]);
    // ยอดรวมเทียบในหน่วยย่อ: 20 + 30,000 = 50 = ລວມ50,000
    const ticket = parseTicket("32=20\n33=30,000\nລວມ50,000");
    expect(ticket.typedTotal).toBe(50);
    expect(ticket.declaredTotal).toBe(50);
    expect(ticket.needsReview).toBe(false);
  });

  test("ยอดเต็มจำนวน 5.000ກີບບົນ / 3.000ກີບລ່າງ / 1.000ກີບລາວ ไม่คูณ", () => {
    const ticket = parseTicket(
      "11 51 91 14 54 94 18 58 98 06 46 86 = 5.000ກີບບົນ\n\n11 51 91 14 54 94 18 58 98 06 46 86 = 3.000ກີບລ່າງ\n\n911 951 991 914 954 994 918 958 998 906 946 986 = 1.000ກີບລາວ",
    );
    expect(ticket.issues).toEqual([]);
    const line = (n: number) => ticket.bets.filter((b) => b.line === n);
    expect(line(1).every((b) => b.position === "TOP" && b.amount === 5000)).toBe(true);
    expect(line(3).every((b) => b.position === "BOTTOM" && b.amount === 3000)).toBe(true);
    expect(line(5).every((b) => b.position === "TOP" && b.amount === 1000)).toBe(true);
    expect([line(1).length, line(3).length, line(5).length]).toEqual([12, 12, 12]);
    // ยอดรวมแบบย่อยังเทียบได้: 12×5 + 12×3 + 12×1 = 108 (พัน)
    expect(ticket.typedTotal).toBe(108);
    // ยอดรวมแบบย่อเกิน 999 ยังคูณ (ລວມ1.800 = 1,800,000)
    expect(parseTicket("32=1000*800\nລວມ1.800").declaredTotal).toBe(1800);
  });

  test("ລາວ200,000 = ยอดรวมที่แจ้ง", () => {
    const ticket = parseTicket("01-41-81-30-70-19-59-99:20\n501-541-581-530-570-519-559-599:5\nລາວ200,000");
    expect(ticket.bets).toHaveLength(16);
    expect(ticket.declaredTotal).toBe(200);
    expect(ticket.issues.map((i) => i.code)).toEqual([]);
  });

  test("ລາວ นำหน้ารายการ (ລາວ03-43-83=5) = ชื่อหวย ไม่ใช่ยอดรวม ລວມ", () => {
    const ticket = parseTicket("11 51 91 211 251 291 411 :7\n511 551 591 351:11\nລາວ03-43-83-603-643-683=5");
    expect(ticket.bets).toHaveLength(17);
    expect(ticket.declaredTotal).toBeNull();
    expect(ticket.typedTotal).toBe(123);
    expect(ticket.issues.map((i) => i.code)).toEqual([]);
  });

  test("ชื่อลูกค้าเว้นวรรคนำหน้ารายการ (ສາວຫູ້າ 01-41-81:5) = หมายเหตุ ไม่ใช่เลขผิด", () => {
    const ticket = parseTicket("ສາວຫູ້າ 01-41-81:5");
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual([
      "01 TOP 5000", "41 TOP 5000", "81 TOP 5000",
    ]);
    expect(ticket.notes).toEqual(["ສາວຫູ້າ"]);
    expect(ticket.issues).toEqual([]);
  });

  test("ข้อความที่มีแต่ยอดรวม (ส่งแยกข้อความ) คืนยอดรวมโดยไม่มีรายการ", () => {
    const ticket = parseTicket("ລວມ150");
    expect(ticket.bets).toEqual([]);
    expect(ticket.declaredTotal).toBe(150);
    expect(ticket.needsReview).toBe(false);
  });
});

describe("บรรทัด B เดี่ยว ๆ ด้านบน/ด้านล่าง = โพยบาท", () => {
  const brief2 = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.currency} ${b.amount}`);

  test("B ด้านบน / b ด้านล่าง / (B) / ฿ / B ใต้ยอดรวม → ทุกรายการที่ไม่ระบุสกุลเงินเป็นบาท ไม่คูณ", () => {
    for (const text of ["B\n32=100\n45=50", "32=100\n45=50\nb", "(B)\n32=100\n45=50", "฿\n32=100\n45=50", "32=100\n45=50\nລວມ150\nB"]) {
      expect(brief2(text)).toEqual(["32 THB 100", "45 THB 50"]);
    }
  });

  test("ລາວ/ເງິນບາດ฿ (หวยลาว จ่ายเงินบาท) = โพยบาท · ລາວ / ເງິນກີບ เดี่ยว ๆ ยังเป็นกีบ", () => {
    expect(brief2("55=10\n54=10\n45=10\nລາວ/ເງິນບາດ฿")).toEqual(["55 THB 10", "54 THB 10", "45 THB 10"]);
    expect(brief2("ເງິນບາດ\n32=100")).toEqual(["32 THB 100"]);
    expect(brief2("55=10\nລາວ")).toEqual(["55 LAK 10000"]);
    expect(brief2("55=10\nເງິນກີບ")).toEqual(["55 LAK 10000"]);
  });

  test("บนล่างเงินบาด฿ ท้ายโพย → ทุกรายการบนล่าง เป็นบาท", () => {
    const ticket = parseTicket("01  300\n41  1000\n81  300\n11  200\n51  300\n91  1000\nบนล่างเงินบาด฿");
    expect(ticket.issues).toEqual([]);
    expect(ticket.typedTotal).toBe(6200);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.currency} ${b.amount}`)).toEqual([
      "01T THB 300", "01B THB 300", "41T THB 1000", "41B THB 1000", "81T THB 300", "81B THB 300",
      "11T THB 200", "11B THB 200", "51T THB 300", "51B THB 300", "91T THB 1000", "91B THB 1000",
    ]);
  });

  test("ชื่อลูกค้าก่อนบรรทัด B ยังนับเป็นด้านบน", () => {
    expect(brief2("ນ້ອຍ\nB\n32=100")).toEqual(["32 THB 100"]);
  });

  test("รายการที่เขียน ກີບ เองยังเป็นกีบ", () => {
    expect(brief2("B\n32=100\n45=50ກີບ")).toEqual(["32 THB 100", "45 LAK 50000"]);
  });

  test("B คั่นกลางระหว่างรายการ / คำที่ขึ้นต้นด้วย B → ไม่นับ ยังเป็นกีบ", () => {
    expect(brief2("32=100\nB\n45=50")).toEqual(["32 LAK 100000", "45 LAK 50000"]);
    expect(brief2("Bee\n32=100")).toEqual(["32 LAK 100000"]);
  });
});

describe("หลายเลขในแถวเดียว ยอดเดียว (10 20 30 50/5ບລ)", () => {
  const brief3 = (text: string) => parseTicket(text).bets.map((b) => `${b.number}${b.position[0]}${b.amount}`);
  const expected = ["10T5000", "10B5000", "20T5000", "20B5000", "30T5000", "30B5000", "50T5000", "50B5000"];

  test("แถวเดียวคั่นยอดด้วย / และแบบที่ AI กระจายเป็นบรรทัดละเลข → ได้รายการเดียวกัน", () => {
    expect(brief3("10 20 30 50/5ບລ")).toEqual(expected);
    expect(brief3("10=5ບລ\n20=5ບລ\n30=5ບລ\n50=5ບລ")).toEqual(expected);
  });

  test("เลข 3 ตัวในแถว ບລ → ลงบนอย่างเดียว ไม่มีล่าง", () => {
    expect(brief3("10 590 30/5ບລ")).toEqual(["10T5000", "10B5000", "30T5000", "30B5000", "590T5000"]);
    expect(brief3("590=5ບລ")).toEqual(["590T5000"]);
  });
});

describe("= คั่นระหว่างเลข (00=20=60=400=420=460=ໂຕ10ພ.ບ.ລ)", () => {
  const brief4 = (text: string) => parseTicket(text).bets.map((b) => `${b.number}${b.position[0]}${b.amount}`);

  test("= ทุกตัวยกเว้นตัวสุดท้ายคั่นเลข → อ่านเหมือนคั่นด้วยจุด", () => {
    const ticket = parseTicket("00=20=60=400=420=460=ໂຕ10ພ.ບ.ລ");
    expect(ticket.issues).toEqual([]);
    expect(brief4("00=20=60=400=420=460=ໂຕ10ພ.ບ.ລ")).toEqual(brief4("00.20.60.400.420.460=ໂຕ10ພ.ບ.ລ"));
    expect(brief4("00=20=ໂຕ10ບລ")).toEqual(["00T10000", "00B10000", "20T10000", "20B10000"]);
    expect(parseTicket("32=100=200").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(brief4("00=20=60=400=420=460=ໂຕ10ພ.ບ.ລ")).toEqual([
      "00T10000", "00B10000", "20T10000", "20B10000", "60T10000", "60B10000", "400T10000", "420T10000", "460T10000",
    ]);
  });
});

describe("ลัก (สะกดไทยไม่มี ห) = ຫລັກ", () => {
  test("11/51/91/=300 · ลัก1/5=300 · ลัก4/9=200 → เติมหลักร้อย 1 5 ตัวละ 300 · 4 9 ตัวละ 200", () => {
    const ticket = parseTicket("11/51/91/=300\nลัก1/5=300\nลัก4/9=200");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual([
      "11 300000", "51 300000", "91 300000",
      "111 300000", "151 300000", "191 300000", "511 300000", "551 300000", "591 300000",
      "411 200000", "451 200000", "491 200000", "911 200000", "951 200000", "991 200000",
    ]);
  });
});

describe("บาด (ບາດ พิมพ์ด้วยตัวไทย) = บาท", () => {
  const brief5 = (text: string) => parseTicket(text).bets.map((b) => `${b.number}${b.position[0]} ${b.currency} ${b.amount}`);

  test("บรรทัด บาด ท้ายโพย → ทั้งโพยเป็นบาท ไม่คูณ", () => {
    expect(brief5("07=50×50\n91=100×100\n915=20\nบาด")).toEqual([
      "07T THB 50", "07B THB 50", "91T THB 100", "91B THB 100", "915T THB 20",
    ]);
  });

  test("บาด ท้ายยอด → บาท", () => {
    expect(brief5("32=100บาด")).toEqual(["32T THB 100"]);
  });
});

describe("ປ່ຽງ (พิมพ์ ຽ แทน ອ) = ປ່ອງ · ລວມ ติดท้ายยอด", () => {
  test("61 / 16 / 521 / ປ່ຽງ20ລວມ160 → ทุกเลขบน เลขละ 20 · ยอดรวม 160", () => {
    const ticket = parseTicket("61\n16\n14\n521\n561\n516\n514\n56\nປ່ຽງ20ລວມ160");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual([
      "61T 20000", "16T 20000", "14T 20000", "521T 20000", "561T 20000", "516T 20000", "514T 20000", "56T 20000",
    ]);
    expect(ticket.declaredTotal).toBe(160);
  });
});

describe("ชื่อลูกค้านำหน้ายอดรวม", () => {
  test("ສາວໂນ.ລວມ16ພັນ = หมายเหตุชื่อ + ยอดรวม 16", () => {
    const ticket = parseTicket("712\n792\n732\n772\n132\n172\n632\n672=2ພັນ\nສາວໂນ.ລວມ16ພັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["ສາວໂນ"]);
    expect(ticket.declaredTotal).toBe(16);
  });
});

describe("วงเล็บก่อนยอดหลักเดียว = ตัวคั่นยอด", () => {
  test("410;3 / 490(3 / 550;3 → 490 บน เลขละ 3", () => {
    const ticket = parseTicket("410;3\n490(3\n550;3\nລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual(["410T 3000", "490T 3000", "550T 3000"]);
  });
});

describe("ชื่อลูกค้านำหน้ายอดใต้เส้นคั่น", () => {
  test("--- / ອ.ເຕວ  56 = หมายเหตุชื่อ + ยอดรวม 56", () => {
    const ticket = parseTicket("24.64.11.51.91.31.71=5\nຫລັກ5=3\n---\nອ.ເຕວ  56");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toContain("ອ.ເຕວ");
    expect(ticket.declaredTotal).toBe(56);
  });
});

describe("วันที่ไม่มีปี · เส้นคั่น --", () => {
  test("7/10 / ລາວ / 19.59.99.00.20.60=3*3 / -- / ດຳ 36", () => {
    const ticket = parseTicket("7/10\nລາວ\n19.59.99.00.20.60=3*3\n--\nດຳ 36");
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toContain("7/10");
    expect(ticket.notes).toContain("ດຳ");
    expect(ticket.declaredTotal).toBe(36);
  });
});

describe("เครื่องหมายที่ติดบนตัวเลข = พิมพ์พลาด เก็บเฉพาะตัวเลข", () => {
  test("0̂6 46 86=1×1 · 0ໍ6 · 0่6 → 06 46 86 บนล่าง", () => {
    for (const mark of ["\u0302", "\u030B", "\u0ECD", "\u0E48"]) {
      const ticket = parseTicket(`0${mark}6 46 86=1×1`);
      expect(ticket.issues).toEqual([]);
      expect(ticket.bets.map((b) => `${b.number}${b.position[0]}`)).toEqual(["06T", "06B", "46T", "46B", "86T", "86B"]);
    }
  });
});

describe("= พิมพ์แทนตัวคั่นเลข 3 ตัว", () => {
  test("860=820-860=5 = 860-820-860=5", () => {
    const ticket = parseTicket("860=820-860=5");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual(["860T 5000", "820T 5000", "860T 5000"]);
  });
});

describe("หลายชุด เลข-ยอดK ในบรรทัดเดียว · ເລຂບນ = ເລກບົນ", () => {
  test("36-39-100,000K 436-439-25,000Kເລຂບນລາວ → 36 39 บน 100,000 · 436 439 บน 25,000", () => {
    const ticket = parseTicket("36-39-100,000K 436-439-25,000Kເລຂບນລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual([
      "36T 100000", "39T 100000", "436T 25000", "439T 25000",
    ]);
  });
});

describe("หลายชุด เลข-ยอดB ติดกันไม่เว้นวรรค", () => {
  test("76-79-200B476-479-50Bເລກບົນລາວ = 76-79-200B + 476-479-50B", () => {
    const ticket = parseTicket("76-79-200B476-479-50Bເລກບົນລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.currency} ${b.amount}`)).toEqual([
      "76T THB 200", "79T THB 200", "476T THB 50", "479T THB 50",
    ]);
  });
});

describe("หลายชุด เลข-ยอดB ติดกันไม่เว้นวรรค", () => {
  test("76-79-200B476-479-50Bເລຂບນລາວ → 76 79 บน 200 บาท · 476 479 บน 50 บาท", () => {
    const ticket = parseTicket("76-79-200B476-479-50Bເລຂບນລາວ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.currency} ${b.amount}`)).toEqual([
      "76T THB 200", "79T THB 200", "476T THB 50", "479T THB 50",
    ]);
  });
});

describe("เลข:ยอด แล้ว ລວມ ติดท้าย", () => {
  test("32-72-29-69-24-64:100ລວມ600 → 6 เลข บน เลขละ 100 · ยอดรวม 600", () => {
    const ticket = parseTicket("32-72-29-69-24-64:100ລວມ600");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual([
      "32T 100000", "72T 100000", "29T 100000", "69T 100000", "24T 100000", "64T 100000",
    ]);
    expect(ticket.declaredTotal).toBe(600);
  });
});

describe("เลขคั่นช่องว่าง + ยอดหลักพัน (3.000) ไม่มี =", () => {
  test("732 772 3.000 / 371 372 374 3.000 → บน เลขละ 3,000", () => {
    const ticket = parseTicket("265 225 : 3.000\n732 772 3.000\n371 372 374 3.000\n71 31 74 34 : 3.000₭");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual([
      "265T 3000", "225T 3000", "732T 3000", "772T 3000", "371T 3000", "372T 3000", "374T 3000",
      "71T 3000", "31T 3000", "74T 3000", "34T 3000",
    ]);
  });
});

describe("ລ່າງ30฿ ใต้รายการที่ไม่ระบุฝั่ง = ฝั่งล่าง + ยอดรวม", () => {
  test("02=. 10 / 42=. 10 / 82=. 10 / ລ່າງ30฿ → ล่าง เลขละ 10 บาท · ยอดรวม 30", () => {
    const ticket = parseTicket("11=10\nລວມ10฿\n\n02=. 10\n42=. 10\n82=. 10\nລ່າງ30฿");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.currency} ${b.amount}`)).toEqual([
      "11T THB 10", "02B THB 10", "42B THB 10", "82B THB 10",
    ]);
    expect(ticket.declaredTotal).toBe(40);
  });

  test("ยอดไม่เท่าผลรวมด้านบน → ยังส่งให้คนตรวจ", () => {
    expect(parseTicket("02=. 10\n42=. 10\nລ່າງ30฿").issues.length).toBeGreaterThan(0);
  });
});

describe("= ซ้ำ (790==2) = =", () => {
  test("710=2 / 790==2 → 790 บน 2", () => {
    const ticket = parseTicket("710=2\n790==2");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual(["710T 2000", "790T 2000"]);
  });
});

describe("เลข.ยอด หัว-ท้าย ยอดเท่ากัน + เลขเดี่ยวตรงกลาง", () => {
  test("526.20 / 566 / 26 / 66 / 562 / 522 / 22 / 62.20 → ทุกเลขบน เลขละ 20", () => {
    const ticket = parseTicket("526.20\n566\n26\n66\n562\n522\n22\n62.20");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual([
      "526T 20000", "566T 20000", "26T 20000", "66T 20000", "562T 20000", "522T 20000", "22T 20000", "62T 20000",
    ]);
  });

  test("ยอดท้ายไม่เท่ากัน → ยังส่งให้คนตรวจ", () => {
    expect(parseTicket("526.20\n566\n62.30").issues.length).toBeGreaterThan(0);
  });
});

describe("ຊື້ເລກ + คำเรียกแม่หวย หน้าเลข", () => {
  test("ຊື້ເລກແມ່ 15 55 95 ໂຕລະ20ພັນ → 15 55 95 บน เลขละ 20", () => {
    const ticket = parseTicket("ຊື້ເລກແມ່ 15 55 95 ໂຕລະ20ພັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number}${b.position[0]} ${b.amount}`)).toEqual(["15T 20000", "55T 20000", "95T 20000"]);
  });

  test("ເລກລ່າງ 15=20 → คำกำกับฝั่งไม่ถูกตัดเป็นคำเรียก", () => {
    expect(parseTicket("ເລກລ່າງ 15=20").bets.map((b) => b.position)).not.toContain("TOP");
  });
});

describe("เลขหลักเดียวกลางรายการ = ยอดของชุดก่อนหน้า", () => {
  test("01-41-81-3-070-11-51-91=5 ຫລັກ7=3", () => {
    const ticket = parseTicket("01-41-81-3-070-11-51-91=5 ຫລັກ7=3");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets.map((b) => `${b.number} ${b.amount}`)).toEqual([
      "01 3000", "41 3000", "81 3000",
      "070 5000", "11 5000", "51 5000", "91 5000",
      "701 3000", "741 3000", "781 3000", "711 3000", "751 3000", "791 3000",
    ]);
  });
});

describe("ໂຕ3 แล้วบรรทัด ບົນ-ລ່າງ เปล่า ๆ = เลขด้านบนลงบนล่าง", () => {
  test("28 / 68 / 29 / 69 / 32 / 72 / ໂຕ3 / ບົນ-ລ່າງ / ລວມ36,000 → บนล่าง เลขละ 3 · ยอดตรง", () => {
    const ticket = parseTicket("28\n68\n29\n69\n32\n72\nໂຕ3\nບົນ-ລ່າງ\nລວມ36,000");
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(12);
    expect(ticket.bets.every((b) => b.amount === 3000)).toBe(true);
    expect(ticket.bets.filter((b) => b.position === "BOTTOM").map((b) => b.number)).toEqual(["28", "68", "29", "69", "32", "72"]);
    expect(ticket.typedTotal).toBe(36);
  });
});

describe("parseTicket — โพยจริงชุด 2026-10-16", () => {
  const brief = (text: string) => parseTicket(text).bets.map((b) => `${b.number} ${b.position} ${b.amount}${b.currency === "THB" ? "฿" : ""}`);
  const ok = (text: string) => {
    const ticket = parseTicket(text);
    expect(ticket.issues).toEqual([]);
    return ticket;
  };

  test("บ ไทยท้าย บน×ล่าง / ในโพยบาท = บาท", () => {
    expect(ok("16.200×200บ\n56.200×200บ\n96.200×200บ\nอแล้ด1200บาด").typedTotal).toBe(1200);
    expect(brief("16.200×200บ")).toEqual(["16 TOP 200฿", "16 BOTTOM 200฿"]);
    const ticket = ok("616.90บ\n656\n696\n916\n956\n996.90บ\nอแล้ด540บาด");
    expect(ticket.bets.every((b) => b.amount === 90 && b.currency === "THB")).toBe(true);
    expect(ticket.typedTotal).toBe(540);
    // ไม่มีบริบทบาท = ยังกำกวม
    expect(parseTicket("616.90บ").needsReview).toBe(true);
  });

  test("บ ไทยคั่นเลขกับยอด = บน: 02/42/82บ1แสน · หลัก2บ50", () => {
    const ticket = ok("02/42/82บ1แสน\nหลัก2บ50\nลวม450тн");
    expect(brief("02/42/82บ1แสน\nหลัก2บ50")).toEqual([
      "02 TOP 100000", "42 TOP 100000", "82 TOP 100000", "202 TOP 50000", "242 TOP 50000", "282 TOP 50000",
    ]);
    expect(ticket.typedTotal).toBe(450);
  });

  test("หัวยอด ตัวละ 50 บาท บนล่าง → บรรทัด 03-30 เป็นเลขสองตัว ไม่ใช่ เลข-ยอด", () => {
    const ticket = ok("ตัวละ 50 บาท บนล่าง\n03-30\n05-50\n\nตัวละ 100 บาท บนล่าง\n25-52");
    expect(ticket.bets.map((b) => `${b.number} ${b.position} ${b.amount}`)).toEqual([
      "03 TOP 50", "03 BOTTOM 50", "30 TOP 50", "30 BOTTOM 50", "05 TOP 50", "05 BOTTOM 50", "50 TOP 50", "50 BOTTOM 50",
      "25 TOP 100", "25 BOTTOM 100", "52 TOP 100", "52 BOTTOM 100",
    ]);
  });

  test("บรรทัดยอด 50x50฿ เปล่า ๆ = ยอดของเลขด้านบน", () => {
    expect(ok("15\n51\n28\n82\n33\n50x50฿\n\n89\n98\n99\n100x100฿").typedTotal).toBe(1100);
    expect(brief("11\n36\n100x100฿")).toEqual(["11 TOP 100฿", "11 BOTTOM 100฿", "36 TOP 100฿", "36 BOTTOM 100฿"]);
  });

  test("หลายชุดในบรรทัดเดียวหลังยอด฿ + คำกำกับ · ไทย ท้ายยอดไม่มีผล", () => {
    const ticket = ok("14-41-54-94-75-76-200฿\n594-775-676-541-100฿เลขบนไทย 41=300฿เลขล่างไทย");
    expect(ticket.typedTotal).toBe(1900);
    expect(ticket.bets.at(-1)).toMatchObject({ number: "41", position: "BOTTOM", amount: 300, currency: "THB" });
  });

  test("ชื่อ + ໄທລວມ = ยอดรวม", () => {
    const ticket = ok("114 411 141 =2\n 11 41 14=3\nກົງ ໄທລວມ 15ພ");
    expect(ticket.declaredTotal).toBe(15);
    expect(ticket.notes).toContain("ກົງ");
  });

  test("ยอดรวมไม่ตรง → บรรทัดเลขล้วนเหนือ เลข=ยอด ใช้ยอดเดียวกัน (ตัวท้ายเป็นเลข)", () => {
    const ticket = ok(
      "ໄທ\n33 73 34 74 20 71 31 48\n133 173 273 120 820 133 833 933 134 371 271 831 =10\n23 023 923 823 =10\n 24 64 124 164 924 964 024 064=10\nລວມ:320 ເອື້ອຍອ້ຍ",
    );
    expect(ticket.bets).toHaveLength(32);
    expect(ticket.bets.every((b) => b.amount === 10_000)).toBe(true);
    // ไม่มียอดรวม = อ่านแบบเดิม
    expect(parseTicket("33 73 48\n133 =10").bets[0]).toMatchObject({ number: "33", amount: 48_000 });
  });

  test("ยอดรวมสองสกุล: ລ 30K / 250B", () => {
    const ticket = ok("11=15k\n51=15k\n91=200B\n091=50B\nລ 30K\n250B\nສີອໂບ");
    expect(ticket.declaredTotal).toBe(280);
    expect(ticket.typedTotal).toBe(280);
  });

  test("Luk 4 kup 5 = ຫລັກ 4 ກັບ 5 · Hu 20 ท้ายชุด", () => {
    const ticket = ok("16/56/96/06/46/86\nLuk 4 kup 5\nHu 20");
    expect(ticket.bets.map((b) => b.number)).toEqual(["416", "456", "496", "406", "446", "486", "516", "556", "596", "506", "546", "586"]);
    expect(ticket.typedTotal).toBe(240);
    expect(ok("16 56\nຫລັກ 4 ກັບ 5\nໂຕ20").bets).toHaveLength(4);
  });
});

describe("parseTicket — โพยจริงชุด 2026-10-16 (2)", () => {
  const ok = (text: string) => {
    const ticket = parseTicket(text);
    expect(ticket.issues).toEqual([]);
    return ticket;
  };
  const numbers = (text: string) => ok(text).bets.map((b) => `${b.number} ${b.position} ${b.amount / 1000}`);

  test("ຫຼັກ0ຮອດ9 = หลักร้อย 0 ถึง 9", () => {
    const ticket = ok("26,66=10\nຫຼັກ0ຮອດ9=2\nລວມ=60\nພໍ່ເທບ");
    expect(ticket.bets.filter((b) => b.digits === 3)).toHaveLength(20);
    expect(ticket.typedTotal).toBe(60);
  });

  test("ชื่อสัตว์แทนเลข: ໄກ່=10ບລ / ไก่=10บล", () => {
    const expected = ["28 TOP 10", "28 BOTTOM 10", "68 TOP 10", "68 BOTTOM 10", "528 TOP 10", "568 TOP 10"];
    expect(numbers("ໄກ່=10ບລ\nຫລັກ5=10")).toEqual(expected);
    expect(numbers("ไก่=10บล\nหลัก5=10")).toEqual(expected);
    expect(numbers("ໝາ ໄກ່ ໂຕ5").map((n) => n.split(" ")[0])).toEqual(["11", "51", "91", "28", "68"]);
    expect(parseTicket("ໝາກ=5").needsReview).toBe(true);
  });

  test("บรรทัดยอด ບົນ3ລ່າງ2 เปล่า ๆ = ยอดของเลขด้านบน", () => {
    const ticket = ok("64\n24\n46\n28\n74\n68\n76\n58\n97\n07\nບົນ3ລ່າງ2\nລວມ50000");
    expect(ticket.bets).toHaveLength(20);
    expect(ticket.typedTotal).toBe(50);
  });

  test("ໂຕ.2 = ໂຕ2", () => {
    expect(ok("08.48.28.68.ໂຕ20\n38.78..18.58.98.88..ໂຕ2\n39.79.09.49ໂຕ.2\nລວມ_100\nລຸງຖາ").typedTotal).toBe(100);
  });

  test("หลายชุด เลข=ยอด + ຫລັກ ในบรรทัดเดียว — ຫລັກ ใช้เลขฐานของชุดตัวเอง", () => {
    const ticket = ok("11-51-91=10 ຫລັກ5=10 ....| 12-52-92-25-65-89=5 ຫລັກ6=3");
    expect(ticket.bets.filter((b) => b.digits === 3).map((b) => b.number)).toEqual([
      "511", "551", "591", "612", "652", "692", "625", "665", "689",
    ]);
    expect(ticket.typedTotal).toBe(108);
  });

  test("68::20 / 28∶20 · 2820 ที่ลืมตัวคั่น (ยอดรวมยืนยัน)", () => {
    const tail = "\n328:3\n368:3\n428:2\n468:2\nລວມ50,000";
    for (const first of ["28:20", "28∶20", "2820"]) {
      expect(ok(`${first}\n68::20${tail}`).typedTotal).toBe(50);
    }
    // ไม่มียอดรวม = ไม่เดา
    expect(parseTicket("2820\n68:20").needsReview).toBe(true);
  });
});

describe("=ยอด เปล่า ๆ บรรทัดท้ายโพย = ยอดรวม", () => {
  test("ใต้รายการที่มียอดครบแล้ว (เว้นบรรทัดก็ได้) = ยอดรวม ตรงกัน = ไม่มีปัญหา", () => {
    const ticket = parseTicket("38-83-28-82-11-31-13-200*200\n\n\n=2800", { defaultCurrency: "THB" });
    expect(ticket.bets).toHaveLength(14);
    expect(ticket.declaredTotal).toBe(2800);
    expect(ticket.issues).toEqual([]);
  });

  test("ยอดรวมไม่ตรง = TOTAL_MISMATCH ให้คนตรวจ", () => {
    const ticket = parseTicket("38-83-28-82-11-31-13-200*200\n=2000", { defaultCurrency: "THB" });
    expect(ticket.issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });

  test("ยังเป็นยอดเลขละเมื่อมีเลขรอยอด · ไม่ใช่บรรทัดท้าย = ไม่ถือเป็นยอดรวม", () => {
    expect(parseTicket("12 34\n=20").declaredTotal).toBeNull();
    expect(parseTicket("12=10\n=20\n34=5").declaredTotal).toBeNull();
  });
});

describe("เลขที่บิลที่ลูกค้าบอกไว้ = หมายเหตุ", () => {
  test("บิล61 รวม 200 → บิล61 เป็นหมายเหตุ · รวม 200 เป็นยอดรวม", () => {
    const ticket = parseTicket("059=100*100\nบิล61 รวม 200", { defaultCurrency: "THB", threeDigitBottom: true });
    expect(ticket.issues).toEqual([]);
    expect(ticket.notes).toEqual(["บิล61"]);
    expect(ticket.declaredTotal).toBe(200);
  });

  test("บิล / ບິນ / ບິນທີ / bill# + เลข ไม่ใช่รายการแทง", () => {
    for (const label of ["บิล 61", "ບິນ12", "ບິນທີ 5", "bill#3"]) {
      const ticket = parseTicket(`${label}\n12=10`);
      expect(ticket.issues).toEqual([]);
      expect(ticket.notes).toEqual([label]);
      expect(ticket.bets).toHaveLength(1);
    }
  });
});

describe("คำกำกับฝั่ง/สกุลเงินท้ายเลข ก่อน = (89ล่าง =100)", () => {
  test("ฝั่งหน้า = ใช้กับยอดหลัง =", () => {
    expect(brief(parseTicket("89ล่าง =100").bets)).toEqual(["89 BOTTOM LAK 100000"]);
    expect(brief(parseTicket("89ລ່າງ=100").bets)).toEqual(["89 BOTTOM LAK 100000"]);
    expect(brief(parseTicket("12.34ບລ=10").bets)).toEqual([
      "12 TOP LAK 10000",
      "12 BOTTOM LAK 10000",
      "34 TOP LAK 10000",
      "34 BOTTOM LAK 10000",
    ]);
  });

  test("ฝั่งหน้า = + สกุลเงินท้ายยอด", () => {
    expect(brief(parseTicket("89ล่าง=100฿").bets)).toEqual(["89 BOTTOM THB 100"]);
  });

  test("เลข 3 ตัวล่าง: ตามตั้งค่ากลุ่ม", () => {
    expect(parseTicket("689ล่าง=10").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
    expect(brief(parseTicket("689ล่าง=10", { threeDigitBottom: true }).bets)).toEqual(["689 BOTTOM LAK 10000"]);
  });
});

describe("ยอดที่เขียนเป็นผลบวก = ซื้อเลขเดิมหลายครั้ง (370=30+30)", () => {
  test("แต่ละยอดเป็นรายการแยก", () => {
    const ticket = parseTicket("370=30+30");
    expect(ticket.issues).toEqual([]);
    expect(brief(ticket.bets)).toEqual(["370 TOP LAK 30000", "370 TOP LAK 30000"]);
    expect(brief(parseTicket("88=200+220\n\nรวม 420", { defaultCurrency: "THB" }).bets)).toEqual([
      "88 TOP THB 200",
      "88 TOP THB 220",
    ]);
  });

  test("20+20+20 / 20*20*20 = ซื้อ 3 ครั้ง (20*20 สองยอดยังเป็น บน×ล่าง)", () => {
    const three = ["370 TOP LAK 20000", "370 TOP LAK 20000", "370 TOP LAK 20000"];
    for (const text of ["370=20+20+20", "370=20*20*20", "370=20x20x20", "370=20×20×20"]) {
      expect([text, parseTicket(text).issues]).toEqual([text, []]);
      expect([text, brief(parseTicket(text).bets)]).toEqual([text, three]);
    }
    expect(brief(parseTicket("12=20*20*20ລ່າງ").bets)).toEqual(["12 BOTTOM LAK 20000", "12 BOTTOM LAK 20000", "12 BOTTOM LAK 20000"]);
    expect(brief(parseTicket("12=20*10").bets)).toEqual(["12 TOP LAK 20000", "12 BOTTOM LAK 10000"]);
  });

  test("คำกำกับท้ายยอดใช้กับทุกครั้ง", () => {
    expect(brief(parseTicket("88.28=10+5ล่าง\n12=10\nรวม 40").bets)).toEqual([
      "88 BOTTOM LAK 10000",
      "28 BOTTOM LAK 10000",
      "88 BOTTOM LAK 5000",
      "28 BOTTOM LAK 5000",
      "12 TOP LAK 10000",
    ]);
  });

  test("ยอดรวมที่แจ้งไม่ตรง = รอตรวจ", () => {
    expect(parseTicket("88=200+220\n\nรวม 400").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });
});

describe("บรรทัดเลขล้วน 4 ตัวขึ้นไป เหนือบรรทัด เลข=ยอด = ใช้ยอดเดียวกัน", () => {
  test("67.76.78.87..05.50.15.51 / 05.50=30×30", () => {
    const ticket = parseTicket("67.76.78.87..05.50.15.51\n05.50=30×30", { defaultCurrency: "THB" });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(20);
    expect(ticket.bets.every((bet) => bet.amount === 30 && bet.currency === "THB")).toBe(true);
  });

  test("เลข 2–3 ตัว ยังกำกวม (อาจเป็น เลข ยอด) · เว้นบรรทัด = ไม่ใช้ยอดด้านล่าง", () => {
    expect(brief(parseTicket("12 34\n56=10").bets)).toEqual(["12 TOP LAK 34000", "56 TOP LAK 10000"]);
    expect(parseTicket("12.34.56.78\n\n90=10").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
  });
});

describe("ยอด + สกุลเงิน บรรทัดท้ายโพย = ยอดรวม (600฿)", () => {
  test("ตรงกับยอดที่คิดได้ = ไม่มีปัญหา", () => {
    const ticket = parseTicket("109=100×100\n90=100×100\n09=100×100\n\n600฿", {
      defaultCurrency: "THB",
      threeDigitBottom: true,
    });
    expect(ticket.declaredTotal).toBe(600);
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(6);
  });

  test("ไม่ตรง = TOTAL_MISMATCH · มีคำบอกฝั่ง (34ล่าง) ไม่ใช่ยอดรวม", () => {
    expect(parseTicket("12=10\n600b").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
    expect(parseTicket("12=10\n34ล่าง").declaredTotal).toBeNull();
  });
});

describe("ตัวล่ะ (พิมพ์ผิดจาก ตัวละ) + บรรทัดเลขล้วนด้านบนใช้ยอดเดียวกัน", () => {
  test("ตัวล่ะ = ตัวละ", () => {
    expect(brief(parseTicket("79 97 ตัวล่ะ 30*30", { defaultCurrency: "THB" }).bets)).toEqual([
      "79 TOP THB 30",
      "79 BOTTOM THB 30",
      "97 TOP THB 30",
      "97 BOTTOM THB 30",
    ]);
  });

  test("92 29 / 28 82 / 23 32 / 79 97 ตัวล่ะ 30*30 / =480 → ทุกเลขบนล่าง 30 ยอดรวมตรง", () => {
    const ticket = parseTicket("92 29\n28 82\n23 32\n79 97 ตัวล่ะ 30*30\n\n\n=480", { defaultCurrency: "THB" });
    expect(ticket.issues).toEqual([]);
    expect(ticket.bets).toHaveLength(16);
    expect(ticket.bets.every((bet) => bet.amount === 30)).toBe(true);
  });
});

describe("ยอดรวมของโพยบาทล้วน = ตามที่พิมพ์ (ไม่หารตัวคูณกีบ)", () => {
  test("36 63 =5000*5000 / =20000 (บาท) → ยอดรวม 20,000 ตรงกัน", () => {
    const ticket = parseTicket("36 63 =5000*5000\n\n\n=20000", { defaultCurrency: "THB" });
    expect(ticket.declaredTotal).toBe(20000);
    expect(ticket.issues).toEqual([]);
  });

  test("ไม่ตรง = แจ้งเป็นยอดบาทที่อ่านง่าย", () => {
    const ticket = parseTicket("36 63 =5000*5000\n\n\n=30000", { defaultCurrency: "THB" });
    expect(ticket.issues.map((i) => i.text)).toEqual(["30000 ≠ 20000"]);
  });

  test("โพยกีบยังใช้หน่วยย่อเหมือนเดิม", () => {
    expect(parseTicket("36 63 =5*5\n\n\n=20000").declaredTotal).toBe(20);
  });
});

describe("ประตู = กลับเลขครบทุกแบบ (281 =20*6ประตู)", () => {
  test("281 6 ประตู แบบละ 20 = 120 · ลงบนอย่างเดียว", () => {
    const ticket = parseTicket("281 =20*6ประตู", { defaultCurrency: "THB", threeDigitBottom: true });
    expect(ticket.bets.map((bet) => bet.number).sort()).toEqual(["128", "182", "218", "281", "812", "821"]);
    expect(ticket.bets.every((bet) => bet.position === "TOP" && bet.amount === 20)).toBe(true);
    expect(ticket.typedTotal).toBe(120);
  });

  test("โพยเต็มในรูป ยอดรวม 480 ตรง", () => {
    const text = "281 =20*6ประตู\n\n127  126 =50*50\n\n436  036  =20*20\n\n415  326  267  965  =10*10\n\n=480";
    const ticket = parseTicket(text, { defaultCurrency: "THB", threeDigitBottom: true });
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBe(480);
  });

  test("เลขซ้ำหลัก (112 = 3 ประตู) · ภาษาลาว ປະຕູ · จำนวนประตูไม่ตรง = อ่านไม่ออก", () => {
    expect(parseTicket("112 =10*3ประตู").bets.map((bet) => bet.number)).toEqual(["112", "121", "211"]);
    expect(parseTicket("28=10x2ປະຕູ").bets.map((bet) => bet.number)).toEqual(["28", "82"]);
    expect(parseTicket("112 =10*6ประตู").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("บรรทัดเลขล้วนใต้ เลข=ยอด ที่ไม่มียอดด้านล่างเลย = ใช้ยอดของบรรทัดบน", () => {
  test("94=20*20 / 49 / 38 / 83 / รวม 300", () => {
    const text = "บิลที่ 16\n\n12=20*50\n21=20*50\n\n94=20*20\n49\n38\n83\n\nรวม 300";
    const ticket = parseTicket(text, { defaultCurrency: "THB" });
    expect(ticket.issues).toEqual([]);
    expect(ticket.declaredTotal).toBe(300);
    expect(brief(ticket.bets.filter((bet) => bet.number === "83"))).toEqual(["83 TOP THB 20", "83 BOTTOM THB 20"]);
  });

  test("มียอดตามมาด้านล่าง = ใช้ยอดด้านล่างตามเดิม", () => {
    expect(brief(parseTicket("94=20*20\n49\n38\n83=10").bets).slice(2)).toEqual([
      "49 TOP LAK 10000",
      "38 TOP LAK 10000",
      "83 TOP LAK 10000",
    ]);
    expect(brief(parseTicket("94=20*20\n49\n38\nໂຕ10").bets).slice(2)).toEqual(["49 TOP LAK 10000", "38 TOP LAK 10000"]);
  });
});

describe("บรรทัดยอดที่คำกำกับอยู่หน้ายอด (=ล่าง200)", () => {
  test("59 / 95 / =ล่าง200 → ทั้งสองเลขล่าง 200", () => {
    expect(brief(parseTicket("59\n95\n=ล่าง200", { defaultCurrency: "THB" }).bets)).toEqual([
      "59 BOTTOM THB 200",
      "95 BOTTOM THB 200",
    ]);
    expect(brief(parseTicket("59\n95\n=ລ່າງ200").bets)).toEqual(["59 BOTTOM LAK 200000", "95 BOTTOM LAK 200000"]);
  });

  test("ฝั่งหน้า + สกุลเงินท้าย · ບລ หน้ายอด", () => {
    expect(brief(parseTicket("59\n95\n=ล่าง200฿").bets)).toEqual(["59 BOTTOM THB 200", "95 BOTTOM THB 200"]);
    expect(parseTicket("59\n95\n=ບລ 20").bets).toHaveLength(4);
  });
});

describe("ฝั่ง + ยอด ไม่มี = (บน ล่าง 50×50)", () => {
  test("เหนือบรรทัดเลข = หัวยอดของเลขด้านล่าง · ยอดรวมตรง", () => {
    const ticket = parseTicket("บน ล่าง  50×50\n98\n89\nพี่นาด รวม 200", { defaultCurrency: "THB" });
    expect(ticket.issues).toEqual([]);
    expect(brief(ticket.bets)).toEqual(["98 TOP THB 50", "98 BOTTOM THB 50", "89 TOP THB 50", "89 BOTTOM THB 50"]);
  });

  test("ใต้บรรทัดเลขที่ยังไม่มียอด = ยอดของเลขเหล่านั้น", () => {
    expect(parseTicket("98\n89\nบน ล่าง 50×50", { defaultCurrency: "THB" }).bets).toHaveLength(4);
    expect(brief(parseTicket("ລ່າງ 20\n12\n34").bets)).toEqual(["12 BOTTOM LAK 20000", "34 BOTTOM LAK 20000"]);
  });
});

describe("เลข ยอด ฝั่ง เว้นวรรค (29 100 ล่าง)", () => {
  test("ตัวท้ายก่อนคำบอกฝั่งคือยอด", () => {
    const ticket = parseTicket("29 100 ล่าง\n39 50 ล่าง", { defaultCurrency: "THB" });
    expect(ticket.issues).toEqual([]);
    expect(brief(ticket.bets)).toEqual(["29 BOTTOM THB 100", "39 BOTTOM THB 50"]);
  });

  test("หลายเลข · ภาษาลาว · ติดกัน", () => {
    expect(parseTicket("29 39 100 ล่าง").bets.map((bet) => bet.number)).toEqual(["29", "39"]);
    expect(brief(parseTicket("29 100ລ່າງ").bets)).toEqual(["29 BOTTOM LAK 100000"]);
  });
});

describe("ตรง = ป่อง · จำนวนประตูก่อนยอด", () => {
  test("889 = ตรง 20 → 889 บน 20", () => {
    expect(brief(parseTicket("889 = ตรง 20", { defaultCurrency: "THB", threeDigitBottom: true }).bets)).toEqual([
      "889 TOP THB 20",
    ]);
  });

  test("988 *3 ประตู ตัวละ430 = 988=430*3ประตู", () => {
    expect(brief(parseTicket("988 *3 ประตู ตัวละ430", { defaultCurrency: "THB" }).bets)).toEqual([
      "988 TOP THB 430",
      "898 TOP THB 430",
      "889 TOP THB 430",
    ]);
  });

  test("โพยเต็มในรูป ยอดรวม 2350 ตรง", () => {
    const text =
      "88 = 260*260\n29 92 =70*70\n29 = 20*20\n889 = ตรง 20\n988  = ตรง 30\n688 = ตรง 20\n" +
      "988 *3 ประตู ตัวละ430\n688 *3 ประตู ตัวละ50\n\nรวม 2350";
    const ticket = parseTicket(text, { defaultCurrency: "THB", threeDigitBottom: true });
    expect(ticket.issues).toEqual([]);
    expect(ticket.typedTotal).toBe(2350);
  });
});

describe("ปต = ประตู (ตัวย่อ)", () => {
  test("688 =800*3ปต → กลับเลข 3 แบบ แบบละ 800 (บนอย่างเดียว)", () => {
    const ticket = parseTicket("688 =800*3ปต", { defaultCurrency: "THB", threeDigitBottom: true });
    expect(ticket.issues).toEqual([]);
    expect(brief(ticket.bets)).toEqual(["688 TOP THB 800", "868 TOP THB 800", "886 TOP THB 800"]);
  });

  test("ป.ต. / ປຕ ก็ได้", () => {
    expect(parseTicket("988 =500*3ป.ต.").bets).toHaveLength(3);
    expect(parseTicket("988 =500*3ປຕ").bets).toHaveLength(3);
  });

  test("โพยเต็มในรูป: คิดได้ 4,220 บาท (ยอดรวมที่แจ้ง 3,900 ไม่ตรง → รอตรวจ)", () => {
    const text = "688  886  868 =20\n\n498 =50*50\n\n688=20*3ประตู\n\n988=50*50\n\n688 =800*3ปต\n988 =500*3ปต\n\n\n=3900฿";
    const ticket = parseTicket(text, { defaultCurrency: "THB", threeDigitBottom: true });
    expect(ticket.typedTotal).toBe(4220);
    expect(ticket.issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });
});

describe("บรรทัดเลข 2–3 ตัวคั่นด้วยเครื่องหมายเหนือบรรทัด เลข=ยอด / ໂຕ = ใช้ยอดด้านล่าง", () => {
  test("โพยเต็มในรูป: 09-49-89 / 30-70 / … / 03-43-83ໂຕ30 → 22 เลข บน เลขละ 30,000 กีบ", () => {
    const text = [
      "09-49-89",
      "30-70",
      "01-41-81",
      "36-76",
      "10-50-90",
      "02-42-82",
      "00-20-60",
      "03-43-83ໂຕ30",
    ].join("\n");
    const ticket = parseTicket(text);
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.bets).toHaveLength(22);
    expect(ticket.bets.map((b) => b.number)).toEqual([
      "09", "49", "89",
      "30", "70",
      "01", "41", "81",
      "36", "76",
      "10", "50", "90",
      "02", "42", "82",
      "00", "20", "60",
      "03", "43", "83",
    ]);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.currency === "LAK" && b.amount === 30_000)).toBe(true);
    expect(ticket.bets[0]?.line).toBe(1);
    expect(ticket.bets[3]?.line).toBe(2);
    expect(ticket.bets.at(-1)?.line).toBe(8);
    expect(ticket.typedTotal).toBe(660);
  });

  test("คั่นด้วย - / . / , / / และชุด 2 ตัวล้วน · แยกหลายชุดคนละยอด · ฝั่งท้ายโพย", () => {
    const twoDash = parseTicket("30-70\n36-76\n22-62ໂຕ30");
    expect(twoDash.issues).toEqual([]);
    expect(brief(twoDash.bets)).toEqual(
      ["30", "70", "36", "76", "22", "62"].map((n) => `${n} TOP LAK 30000`),
    );

    const dotted = parseTicket("09.49.89\n30.70\n03.43.83=30");
    expect(dotted.issues).toEqual([]);
    expect(dotted.bets).toHaveLength(8);
    expect(dotted.bets.every((b) => b.amount === 30_000)).toBe(true);

    const slashed = parseTicket("09/49/89\n30/70\n03/43/83ໂຕ30");
    expect(slashed.issues).toEqual([]);
    expect(slashed.bets).toHaveLength(8);
    expect(slashed.bets.every((b) => b.amount === 30_000)).toBe(true);

    const commaBoth = parseTicket("09,49,89\n30,70\n03,43,83=30ບລ");
    expect(commaBoth.issues).toEqual([]);
    expect(commaBoth.bets).toHaveLength(16);

    const blocks = parseTicket("09-49-89\n30-70\n03-43-83ໂຕ30\n11-51-91\n22-62ໂຕ20");
    expect(blocks.issues).toEqual([]);
    expect(blocks.bets.filter((b) => b.amount === 30_000).map((b) => b.number)).toEqual([
      "09", "49", "89", "30", "70", "03", "43", "83",
    ]);
    expect(blocks.bets.filter((b) => b.amount === 20_000).map((b) => b.number)).toEqual([
      "11", "51", "91", "22", "62",
    ]);

    const bottom = parseTicket("09-49-89\n30-70\n03-43-83ໂຕ30\nລ່າງ");
    expect(bottom.issues).toEqual([]);
    expect(bottom.bets.every((b) => b.position === "BOTTOM" && b.amount === 30_000)).toBe(true);

    const mixedSep = parseTicket("16/56/06\n10-50-90\n11-51-91=30\n36/76=30\n34-74=35\n19-59-99=20\n13/53/93=30");
    expect(mixedSep.issues).toEqual([]);
    expect(mixedSep.bets).toHaveLength(19);
    expect(mixedSep.bets.slice(0, 9).map((b) => `${b.number} ${b.amount}`)).toEqual(
      ["16", "56", "06", "10", "50", "90", "11", "51", "91"].map((n) => `${n} 30000`),
    );
    expect(mixedSep.typedTotal).toBe(550);
  });

  test("กรณีที่ไม่ควรยืมยอด: วันที่หัวโพย · เว้นบรรทัด · บรรทัด เลข-ยอด / เลข/ยอด ที่มียอดเอง", () => {
    const datedSlash = parseTicket("16/11/26\n03/43/83=10");
    expect(datedSlash.issues).toEqual([]);
    expect(datedSlash.notes).toEqual(["16/11/26"]);
    expect(datedSlash.bets.map((b) => b.number)).toEqual(["03", "43", "83"]);

    const datedDash = parseTicket("02-10-26\n03-43-83=10");
    expect(datedDash.issues).toEqual([]);
    expect(datedDash.notes).toEqual(["02-10-26"]);
    expect(datedDash.bets.map((b) => b.number)).toEqual(["03", "43", "83"]);

    expect(parseTicket("09-49-89\n\n03-43-83ໂຕ30").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
    expect(brief(parseTicket("35-50\n32=10").bets)).toEqual(["35 TOP LAK 50000", "32 TOP LAK 10000"]);
    expect(brief(parseTicket("96/50\n32=10").bets)).toEqual(["96 TOP LAK 50000", "32 TOP LAK 10000"]);
    expect(brief(parseTicket("08.48.88-20\n11.51.91-5").bets)).toEqual([
      "08 TOP LAK 20000", "48 TOP LAK 20000", "88 TOP LAK 20000",
      "11 TOP LAK 5000", "51 TOP LAK 5000", "91 TOP LAK 5000",
    ]);
  });
});

describe("=ບ່ອງ10ພັນ / ບ່ອງ = ປ່ອງ (และ = หน้า ປ່ອງ / ຮູ)", () => {
  test("โพยเต็มในรูป: 167 / 168 / 61 / 65 / 67 / 68 / =ບ່ອງ10ພັນ → 6 เลข บน เลขละ 10,000 กีบ", () => {
    const ticket = parseTicket(["167", "168", "61", "65", "67", "68", "=ບ່ອງ10ພັນ"].join("\n"));
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual(
      ["167", "168", "61", "65", "67", "68"].map((n) => `${n} TOP LAK 10000`),
    );
    expect(ticket.bets.map((b) => b.line)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ticket.typedTotal).toBe(60);
  });

  test("รูปแบบอื่นของ ບ່ອງ และ = หน้า ປ່ອງ / ຮູ", () => {
    for (const tail of ["=ບ່ອງ10ພັນ", "=ບ່ອງລະ10ພັນ", "=ປ່ອງ10ພັນ", "=ຮູ10ພັນ", "ບ່ອງ10ພັນ", "ບ່ອງລະ10ພັນ", "บ่อง10พัน"]) {
      const ticket = parseTicket(`61\n65\n${tail}`);
      expect([tail, ticket.issues]).toEqual([tail, []]);
      expect(brief(ticket.bets)).toEqual(["61 TOP LAK 10000", "65 TOP LAK 10000"]);
    }
    expect(brief(parseTicket("61 65 ບ່ອງ10ພັນ").bets)).toEqual(["61 TOP LAK 10000", "65 TOP LAK 10000"]);
    expect(brief(parseTicket("24 64\n=ບ່ອງ5ພັນ").bets)).toEqual(["24 TOP LAK 5000", "64 TOP LAK 5000"]);
  });
});

describe("ทั้งโพยเป็น เลข.ยอด ล้วน (06.20 / 46.20 / 86.20 / 16.10 / 56.10 / 96.10)", () => {
  test("โพยเต็มในรูป: 20 และ 10 คือยอด → 6 รายการ รวม 90,000 กีบ", () => {
    const ticket = parseTicket(["06.20", "46.20", "86.20", "16.10", "56.10", "96.10"].join("\n"));
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "06 TOP LAK 20000",
      "46 TOP LAK 20000",
      "86 TOP LAK 20000",
      "16 TOP LAK 10000",
      "56 TOP LAK 10000",
      "96 TOP LAK 10000",
    ]);
    expect(ticket.typedTotal).toBe(90);
  });

  test("มียอดรวม / ฝั่งท้ายโพยได้ · คู่เลขที่ยอดไม่ซ้ำหรือขึ้นต้นด้วย 0 ยังไม่เดา", () => {
    const withTotal = parseTicket("06.20\n46.20\n16.10\n56.10\n60.000");
    expect(withTotal.issues).toEqual([]);
    expect(withTotal.declaredTotal).toBe(60);

    const withSide = parseTicket("06.20\n46.20\n16.10\n56.10\nລ່າງ");
    expect(withSide.issues).toEqual([]);
    expect(withSide.bets.every((b) => b.position === "BOTTOM")).toBe(true);

    // ต่างยอดแต่ไม่มียอดรวมยืนยัน → อาจเป็นคู่เลข ยังรอตรวจ
    expect(parseTicket("30.70\n36.76\n22.62").issues.map((i) => i.code)).toEqual(["NO_AMOUNT", "NO_AMOUNT", "NO_AMOUNT"]);
    // ต่างยอดแต่มียอดรวมตรงยืนยัน (โหมด wide) → อ่านได้
    const verified = parseTicket("06.20\n46.10\nລວມ 30");
    expect(verified.issues).toEqual([]);
    expect(brief(verified.bets)).toEqual(["06 TOP LAK 20000", "46 TOP LAK 10000"]);
    // เลขขึ้นต้นด้วย 0 หลังจุด (05) ไม่ใช่ยอด
    expect(parseTicket("06.05\n46.05").issues.map((i) => i.code)).toEqual(["NO_AMOUNT", "NO_AMOUNT"]);
  });
});

describe("เลขเรียงหลายบรรทัด + เลข-ยอด ต่อด้วย ລັກ ในบรรทัดเดียวกัน (84-20ລັກ6/7/4/2ໂຕ30ລາວ)", () => {
  test("โพยเต็มในรูป: 19 / 59 / 99 / 04 / 44 / 84-20ລັກ6/7/4/2ໂຕ30ລາວ → 2 ตัว 6 เลข + 3 ตัว 24 เลข", () => {
    const ticket = parseTicket(["19", "59", "99", "04", "44", "84-20ລັກ6/7/4/2ໂຕ30ລາວ"].join("\n"));
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    const two = ticket.bets.filter((b) => b.digits === 2);
    const three = ticket.bets.filter((b) => b.digits === 3);
    expect(two.map((b) => `${b.number} ${b.amount}`)).toEqual(
      ["19", "59", "99", "04", "44", "84"].map((n) => `${n} 20000`),
    );
    expect(three).toHaveLength(24);
    expect(three.every((b) => b.position === "TOP" && b.amount === 30_000)).toBe(true);
    expect(three.slice(0, 6).map((b) => b.number)).toEqual(["619", "659", "699", "604", "644", "684"]);
    expect(three.slice(-6).map((b) => b.number)).toEqual(["219", "259", "299", "204", "244", "284"]);
    expect(ticket.typedTotal).toBe(6 * 20 + 24 * 30);
  });

  test("โพยยาว 13 เลข · หลักเดียว (ລັກ4ໂຕ10) · หลายชุดในข้อความเดียวไม่ปนเลขฐานกัน", () => {
    const big = parseTicket(
      ["06", "46", "86", "09", "49", "89", "10", "50", "90", "32", "72", "26", "66-50ລັກ1/7/4/0ໂຕ30ລາວ"].join("\n"),
    );
    expect(big.issues).toEqual([]);
    expect(big.bets.filter((b) => b.digits === 2)).toHaveLength(13);
    expect(big.bets.filter((b) => b.digits === 3)).toHaveLength(52);
    expect(big.typedTotal).toBe(13 * 50 + 52 * 30);

    const oneHundred = parseTicket(["33", "73", "39", "79", "16", "56", "96-20ລັກ4ໂຕ10"].join("\n"));
    expect(oneHundred.issues).toEqual([]);
    expect(oneHundred.bets.filter((b) => b.digits === 3).map((b) => b.number)).toEqual([
      "433", "473", "439", "479", "416", "456", "496",
    ]);
    expect(oneHundred.typedTotal).toBe(7 * 20 + 7 * 10);

    // สองชุดในข้อความเดียว — ລັກ ของชุดหลังใช้เฉพาะเลขฐานของชุดหลัง
    const twoBlocks = parseTicket(["07", "47", "87-30ລັກ1/7/6ໂຕ50ລາວ", "09", "49", "89-20ລັກ0/9/6ໂຕ20ລາວ"].join("\n"));
    expect(twoBlocks.issues).toEqual([]);
    expect(twoBlocks.bets.filter((b) => b.digits === 3 && b.amount === 50_000)).toHaveLength(9);
    expect(twoBlocks.bets.filter((b) => b.digits === 3 && b.amount === 20_000).map((b) => b.number)).toEqual([
      "009", "049", "089", "909", "949", "989", "609", "649", "689",
    ]);
  });

  test("ລັກ/1/6/7ຕ20ລາວ — มี / หลัง ລັກ และ ຕ ย่อจาก ໂຕ", () => {
    const ticket = parseTicket("30\n70-30ລັກ/1/6/7ຕ20ລາວ");
    expect(ticket.issues).toEqual([]);
    expect(brief(ticket.bets)).toEqual([
      "30 TOP LAK 30000",
      "70 TOP LAK 30000",
      "130 TOP LAK 20000",
      "170 TOP LAK 20000",
      "630 TOP LAK 20000",
      "670 TOP LAK 20000",
      "730 TOP LAK 20000",
      "770 TOP LAK 20000",
    ]);
    expect(ticket.typedTotal).toBe(180);

    // ຕ แบบอื่น และไม่ชนกับ ປຕ (ประตู) หรือชื่อที่ขึ้นต้นด้วย ຕ
    expect(brief(parseTicket("30\n70\nຕ20").bets)).toEqual(["30 TOP LAK 20000", "70 TOP LAK 20000"]);
    expect(brief(parseTicket("30 70 ຕ20").bets)).toEqual(["30 TOP LAK 20000", "70 TOP LAK 20000"]);
    expect(parseTicket("688 =800*3ປຕ").bets.map((b) => b.number)).toEqual(["688", "868", "886"]);
    const named = parseTicket("ຕ້ອຍ 01-41-81:5");
    expect(named.issues).toEqual([]);
    expect(named.notes).toEqual(["ຕ້ອຍ"]);
  });
});

describe("ໂຕລະ = ยอด (949 ໂຕລະ  = 10,000  ກີບ) และ ໃສ່ຫຼັກ ใต้ ໂຕລະ", () => {
  test("โพยเต็มในรูป: ຊື້ລາວ / 199..949 ໂຕລະ = 10,000 ກີບ / 99 ໂຕ 20 ບລ / 92..10 ໂຕລະ 10,000 ກີບ ບົນ ລ່າງ", () => {
    const text = [
      "ຊື້ລາວ",
      "",
      "",
      "199",
      "991",
      "919",
      "299",
      "992",
      "929",
      "499",
      "994",
      "949 ໂຕລະ  = 10,000  ກີບ",
      "",
      "99  ໂຕ 20 ບລ",
      "",
      "",
      "92",
      "29",
      "10",
      "10 ໂຕລະ 10,000  ກີບ  ບົນ ລ່າງ",
    ].join("\n");
    const ticket = parseTicket(text);
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.bets).toHaveLength(19);
    expect(ticket.bets.filter((b) => b.digits === 3).map((b) => `${b.number} ${b.amount}`)).toEqual(
      ["199", "991", "919", "299", "992", "929", "499", "994", "949"].map((n) => `${n} 10000`),
    );
    expect(ticket.bets.filter((b) => b.number === "99").map((b) => `${b.position} ${b.amount}`)).toEqual([
      "TOP 20000",
      "BOTTOM 20000",
    ]);
    expect(ticket.typedTotal).toBe(210);
  });

  test("โพยเต็มในรูป: 08 / 48 / 88 / ໂຕລະ200.000 / ໃສ່ຫຼັກ6ໂຕລະ200.000 → 6 เลข รวม 1,200,000 กีบ", () => {
    const ticket = parseTicket(["08", "48", "88", "ໂຕລະ200.000", "ໃສ່ຫຼັກ6ໂຕລະ200.000"].join("\n"));
    expect(ticket.issues).toEqual([]);
    expect(brief(ticket.bets)).toEqual([
      "08 TOP LAK 200000",
      "48 TOP LAK 200000",
      "88 TOP LAK 200000",
      "608 TOP LAK 200000",
      "648 TOP LAK 200000",
      "688 TOP LAK 200000",
    ]);
    expect(ticket.typedTotal).toBe(1200);
  });
});

describe("ยอดรวม + สกุลเงิน + ชื่อลูกค้าท้ายโพย (🇹🇭160฿ย่าดอน🇹🇭)", () => {
  test("โพยเต็มในรูป: 975..91=20*20฿..10*10฿ / 🇹🇭160฿ย่าดอน🇹🇭 → 10 รายการ ยอดรวม 160 บาทตรง", () => {
    const text = [
      "975=20*20฿",
      "75=20*20฿",
      "57=20*20฿",
      "19=10*10฿",
      "91=10*10฿",
      "🇹🇭160฿ย่าดอน🇹🇭",
    ].join("\n");
    const ticket = parseTicket(text, { threeDigitBottom: true });
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.bets).toHaveLength(10);
    expect(ticket.declaredTotal).toBe(160);
    expect(ticket.typedTotal).toBe(160);
  });

  test("รูปแบบอื่นของ ยอด + สกุลเงิน + ชื่อลูกค้า · ยอดไม่ตรงแจ้ง TOTAL_MISMATCH · ไม่มีสกุลเงินไม่เดา", () => {
    for (const tail of ["160฿ ย่าดอน", "160บาท ย่าดอน", "160บาทย่าดอน", "=160฿ย่าดอน", "🇹🇭160฿ ย่า ดอน🇹🇭"]) {
      const ticket = parseTicket(`75=80*80฿\n${tail}`);
      expect([tail, ticket.issues]).toEqual([tail, []]);
      expect(ticket.declaredTotal).toBe(160);
    }

    const kip = parseTicket("75=20*20\n40.000₭ແມ່ດອນ");
    expect(kip.issues).toEqual([]);
    expect(kip.declaredTotal).toBe(40);

    const mismatch = parseTicket("75=20*20฿\n🇹🇭100฿ย่าดอน🇹🇭");
    expect(mismatch.declaredTotal).toBe(100);
    expect(mismatch.issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);

    // ไม่มีสกุลเงิน หรือมีคำบอกฝั่ง → ไม่นับเป็นยอดรวม
    expect(parseTicket("75=20*20฿\n40ย่าดอน").declaredTotal).toBeNull();
    expect(parseTicket("75=20*20฿\n40฿บนย่าดอน").declaredTotal).toBeNull();
  });
});

describe("# คั่นเลขกับยอด (897#50+50) และ ล่าง คั่นระหว่างเลข 3 ตัวกับเลข 2 ตัวโดยไม่เว้นบรรทัด", () => {
  test("โพยเต็ม: 897#50+50..378#30+20 / ล่าง / 90=50 / 09=50 / ลุงชาติ → บน 14 รายการ + ล่าง 2 รายการ รวม 650", () => {
    const text = [
      "897#50+50",
      "867#50+50",
      "389#50+50",
      "386#50+50",
      "397#30+20",
      "367#30+20",
      "378#30+20",
      "ล่าง",
      "90=50",
      "09=50",
      "ลุงชาติ",
    ].join("\n");
    for (const threeDigitBottom of [false, true]) {
      const ticket = parseTicket(text, { defaultCurrency: "THB", threeDigitBottom });
      expect(ticket.issues).toEqual([]);
      expect(ticket.needsReview).toBe(false);
      expect(ticket.notes).toEqual(["ล่าง", "ลุงชาติ"]);
      expect(ticket.bets).toHaveLength(16);
      expect(brief(ticket.bets)).toEqual([
        "897 TOP THB 50", "897 TOP THB 50",
        "867 TOP THB 50", "867 TOP THB 50",
        "389 TOP THB 50", "389 TOP THB 50",
        "386 TOP THB 50", "386 TOP THB 50",
        "397 TOP THB 30", "397 TOP THB 20",
        "367 TOP THB 30", "367 TOP THB 20",
        "378 TOP THB 30", "378 TOP THB 20",
        "90 BOTTOM THB 50",
        "09 BOTTOM THB 50",
      ]);
      expect(ticket.typedTotal).toBe(650);
    }
  });

  test("# แบบอื่น (มีช่องว่าง / หลายเลข / bill#3 ยังเป็นหมายเหตุ)", () => {
    expect(brief(parseTicket("897 # 50+50", { lakMultiplier: 1 }).bets)).toEqual(["897 TOP LAK 50", "897 TOP LAK 50"]);
    expect(brief(parseTicket("12.34#20ล่าง", { lakMultiplier: 1 }).bets)).toEqual(["12 BOTTOM LAK 20", "34 BOTTOM LAK 20"]);
    const bill = parseTicket("bill#3\n90#50", { lakMultiplier: 1 });
    expect(bill.issues).toEqual([]);
    expect(bill.notes).toEqual(["bill#3"]);
    expect(brief(bill.bets)).toEqual(["90 TOP LAK 50"]);
    // เลข 3 ตัวแล้วปิดท้ายด้วย ล่าง (ไม่มีเลขต่อด้านล่าง) ยังเป็น THREE_DIGIT_BOTTOM ตามเดิม
    expect(parseTicket("897#50\nล่าง").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
  });
});

describe("ต (ไทย) ย่อจาก ตัว เหมือน ຕ (ลาว)", () => {
  test("โพยเต็มในรูป: 00.20.60.ต 50บล / ลัก 4 ต 20 → 2 ตัวบนล่าง 6 รายการ + 3 ตัวบน 3 รายการ รวม 360,000 กีบ", () => {
    const ticket = parseTicket("00.20.60.ต 50บล\nลัก 4 ต 20");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "00 TOP LAK 50000",
      "00 BOTTOM LAK 50000",
      "20 TOP LAK 50000",
      "20 BOTTOM LAK 50000",
      "60 TOP LAK 50000",
      "60 BOTTOM LAK 50000",
      "400 TOP LAK 20000",
      "420 TOP LAK 20000",
      "460 TOP LAK 20000",
    ]);
    expect(ticket.typedTotal).toBe(360);
  });

  test("ต แบบอื่น (ต.50 / ต=50 / บรรทัดยอด / หัวยอด / หลายชุดในบรรทัดเดียว)", () => {
    expect(brief(parseTicket("00.20.ต.50บล", { lakMultiplier: 1 }).bets)).toEqual([
      "00 TOP LAK 50",
      "00 BOTTOM LAK 50",
      "20 TOP LAK 50",
      "20 BOTTOM LAK 50",
    ]);
    expect(brief(parseTicket("00\n20\nต 10", { lakMultiplier: 1 }).bets)).toEqual(["00 TOP LAK 10", "20 TOP LAK 10"]);
    expect(brief(parseTicket("ลาว บนล่าง ต 10\n00,20", { lakMultiplier: 1 }).bets)).toEqual([
      "00 TOP LAK 10",
      "00 BOTTOM LAK 10",
      "20 TOP LAK 10",
      "20 BOTTOM LAK 10",
    ]);
    expect(brief(parseTicket("00 20 ต 10 400 420 ต 5", { lakMultiplier: 1 }).bets)).toEqual([
      "00 TOP LAK 10",
      "20 TOP LAK 10",
      "400 TOP LAK 5",
      "420 TOP LAK 5",
    ]);
  });
});

describe("คำกำกับฝั่ง/สกุลเงินหน้าเลข (ບົນລ່າງ83/38=3 · ບລ80/08=5)", () => {
  test("โพยเต็มในรูป: ບົນລ່າງ83/38/03/30/86/68=3 / ບລ80/08=5 → 16 รายการ รวม 56,000 กีบ", () => {
    const ticket = parseTicket("ບົນລ່າງ83/38/03/30/86/68=3\nບລ80/08=5");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "83 TOP LAK 3000",
      "83 BOTTOM LAK 3000",
      "38 TOP LAK 3000",
      "38 BOTTOM LAK 3000",
      "03 TOP LAK 3000",
      "03 BOTTOM LAK 3000",
      "30 TOP LAK 3000",
      "30 BOTTOM LAK 3000",
      "86 TOP LAK 3000",
      "86 BOTTOM LAK 3000",
      "68 TOP LAK 3000",
      "68 BOTTOM LAK 3000",
      "80 TOP LAK 5000",
      "80 BOTTOM LAK 5000",
      "08 TOP LAK 5000",
      "08 BOTTOM LAK 5000",
    ]);
    expect(ticket.typedTotal).toBe(56);
  });

  test("รูปแบบอื่น (มีช่องว่าง / ไทย / ฿ / ໂຕ) และกรณีฝั่งหรือสกุลขัดกันยังรอตรวจ", () => {
    expect(brief(parseTicket("บนล่าง 80/08=5฿").bets)).toEqual([
      "80 TOP THB 5",
      "80 BOTTOM THB 5",
      "08 TOP THB 5",
      "08 BOTTOM THB 5",
    ]);
    expect(brief(parseTicket("ล่าง 80/08 ໂຕ 5", { lakMultiplier: 1 }).bets)).toEqual([
      "80 BOTTOM LAK 5",
      "08 BOTTOM LAK 5",
    ]);
    expect(brief(parseTicket("ບົນ 01=5", { lakMultiplier: 1 }).bets)).toEqual(["01 TOP LAK 5"]);
    // ฝั่งหรือสกุลเงินขัดกัน → รอตรวจ
    expect(parseTicket("บน 80=5ล่าง").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(parseTicket("฿ 80=5₭").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    // เลข 3 ตัวลงล่างไม่ได้ → THREE_DIGIT_BOTTOM
    expect(parseTicket("ລ່າງ180=5").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
  });
});

describe("แยกยอดเลข 2 ตัวกับเลข 3 ตัวในบรรทัดเดียว (ເລກສອງໂຕລະ…ເລກສາມໂຕລະ…)", () => {
  test("โพยเต็มในรูป: 28..480ເລກສອງໂຕລະ33.000₭ເລກສາມໂຕລະ5.000₭🇱🇦 → 12 รายการ รวม 172,000 กีบ", () => {
    const ticket = parseTicket("28.68.40.80.228.268.240.280.428.468.440.480ເລກສອງໂຕລະ33.000₭ເລກສາມໂຕລະ5.000₭🇱🇦");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "28 TOP LAK 33000",
      "68 TOP LAK 33000",
      "40 TOP LAK 33000",
      "80 TOP LAK 33000",
      "228 TOP LAK 5000",
      "268 TOP LAK 5000",
      "240 TOP LAK 5000",
      "280 TOP LAK 5000",
      "428 TOP LAK 5000",
      "468 TOP LAK 5000",
      "440 TOP LAK 5000",
      "480 TOP LAK 5000",
    ]);
    expect(ticket.typedTotal).toBe(172);
  });

  test("รูปแบบอื่น (ตัวเลข 2/3 · ไทย · สลับลำดับ 3 ก่อน 2 · ระบุฝั่งบนล่าง) และกรณีผิดพลาดยังรอตรวจ", () => {
    expect(brief(parseTicket("28.68.228.268 2ໂຕລະ10ບລ 3ໂຕລະ5").bets)).toEqual([
      "28 TOP LAK 10000",
      "28 BOTTOM LAK 10000",
      "68 TOP LAK 10000",
      "68 BOTTOM LAK 10000",
      "228 TOP LAK 5000",
      "268 TOP LAK 5000",
    ]);
    expect(brief(parseTicket("28.228 เลขสามตัวละ5฿ เลขสองตัวละ20฿").bets)).toEqual([
      "28 TOP THB 20",
      "228 TOP THB 5",
    ]);
    // ระบุ 2 ตัวซ้ำกัน หรือไม่มีเลข 3 ตัวจริง → รอตรวจ
    expect(parseTicket("28.68.228 2ໂຕລະ10 2ໂຕລະ5").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(parseTicket("28.68 2ໂຕລະ10 3ໂຕລະ5").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    // เลข 3 ตัวลงล่างไม่ได้ → THREE_DIGIT_BOTTOM
    expect(parseTicket("28.228 2ໂຕລະ10 3ໂຕລະ5ລ່າງ").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
  });
});

describe("บรรทัดเลข 2 ตัวคั่นด้วยขีดหรือขีดล่างเหนือบรรทัดยอดเปล่า (224-264 / 24-64 / ຮູ30)", () => {
  test("โพยเต็มในรูป: 224-264 / 24-64 / ຮູ30 → 4 เลข บน เลขละ 30,000 กีบ (264 กับ 64 เป็นเลข ไม่ใช่ยอด)", () => {
    const ticket = parseTicket("224-264\n24-64\nຮູ30");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "224 TOP LAK 30000",
      "264 TOP LAK 30000",
      "24 TOP LAK 30000",
      "64 TOP LAK 30000",
    ]);
    expect(ticket.bets.map((b) => b.line)).toEqual([1, 1, 2, 2]);
    expect(ticket.typedTotal).toBe(120);
  });

  test("รูปแบบยอดเปล่าแบบอื่น · ຫລັກ · ขีดล่าง · ไม่กลืนบรรทัดที่มียอดเองอยู่แล้ว", () => {
    for (const tail of ["ໂຕ30", "ປ່ອງ30", "=30", "ຮູ 30"]) {
      const ticket = parseTicket(`224-264\n24-64\n${tail}`);
      expect([tail, ticket.issues]).toEqual([tail, []]);
      expect(brief(ticket.bets)).toEqual(
        ["224", "264", "24", "64"].map((n) => `${n} TOP LAK 30000`),
      );
    }

    expect(brief(parseTicket("224-264\n24-64\nຮູ30ບລ").bets)).toEqual([
      "224 TOP LAK 30000",
      "264 TOP LAK 30000",
      "24 TOP LAK 30000",
      "24 BOTTOM LAK 30000",
      "64 TOP LAK 30000",
      "64 BOTTOM LAK 30000",
    ]);

    expect(brief(parseTicket("224_264\n24_64\nຮູ30").bets)).toEqual(
      ["224", "264", "24", "64"].map((n) => `${n} TOP LAK 30000`),
    );

    expect(brief(parseTicket("24-64\nລັກ2=30").bets)).toEqual(["224 TOP LAK 30000", "264 TOP LAK 30000"]);
    expect(brief(parseTicket("24-64\nລັກ2\nຮູ30").bets)).toEqual(["224 TOP LAK 30000", "264 TOP LAK 30000"]);

    // บรรทัดที่คั่นเลขด้วยตัวอื่นแล้วปิดท้ายด้วย -ยอด / /ยอด ยังคงเป็นยอดของบรรทัดนั้นเอง
    expect(brief(parseTicket("08.48.88-20\n24\nຮູ30").bets)).toEqual([
      "08 TOP LAK 20000",
      "48 TOP LAK 20000",
      "88 TOP LAK 20000",
      "24 TOP LAK 30000",
    ]);
    expect(brief(parseTicket("19 59 99/50\n24\nຮູ30").bets)).toEqual([
      "19 TOP LAK 50000",
      "59 TOP LAK 50000",
      "99 TOP LAK 50000",
      "24 TOP LAK 30000",
    ]);

    // ไม่มีบรรทัดยอดด้านล่าง (หรือเว้นบรรทัดคั่น) → ยังเป็น เลข-ยอด ตามเดิม
    expect(brief(parseTicket("35-50\n\n24\nຮູ30").bets)).toEqual(["35 TOP LAK 50000", "24 TOP LAK 30000"]);
  });
});

describe("คั่นเลขด้วย * หรือ × (10*50*90*29*69*15*55*95*25*65=30)", () => {
  test("โพยเต็มในรูป: 10*50*90*29*69*15*55*95*25*65=30 → 10 เลข บน เลขละ 30,000 กีบ รวม 300,000 กีบ", () => {
    const ticket = parseTicket("10*50*90*29*69*15*55*95*25*65=30");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "10 TOP LAK 30000",
      "50 TOP LAK 30000",
      "90 TOP LAK 30000",
      "29 TOP LAK 30000",
      "69 TOP LAK 30000",
      "15 TOP LAK 30000",
      "55 TOP LAK 30000",
      "95 TOP LAK 30000",
      "25 TOP LAK 30000",
      "65 TOP LAK 30000",
    ]);
    expect(ticket.typedTotal).toBe(300);
  });

  test("รูปแบบอื่น (* / × คั่นเลข · บน×ล่าง · หลายชุด · รอยอดด้านล่าง · 50*50 ยังเป็นยอด บน×ล่าง)", () => {
    expect(brief(parseTicket("10*50=30").bets)).toEqual(["10 TOP LAK 30000", "50 TOP LAK 30000"]);
    expect(brief(parseTicket("10*50*90=30*20").bets)).toEqual([
      "10 TOP LAK 30000",
      "10 BOTTOM LAK 20000",
      "50 TOP LAK 30000",
      "50 BOTTOM LAK 20000",
      "90 TOP LAK 30000",
      "90 BOTTOM LAK 20000",
    ]);
    expect(brief(parseTicket("10×50×90=30฿").bets)).toEqual(["10 TOP THB 30", "50 TOP THB 30", "90 TOP THB 30"]);
    expect(brief(parseTicket("10*50*=30ບລ").bets)).toEqual([
      "10 TOP LAK 30000",
      "10 BOTTOM LAK 30000",
      "50 TOP LAK 30000",
      "50 BOTTOM LAK 30000",
    ]);
    expect(brief(parseTicket("10*50*90 ໂຕ 30").bets)).toEqual(["10 TOP LAK 30000", "50 TOP LAK 30000", "90 TOP LAK 30000"]);
    expect(brief(parseTicket("10*50*90-30").bets)).toEqual(["10 TOP LAK 30000", "50 TOP LAK 30000", "90 TOP LAK 30000"]);
    expect(brief(parseTicket("10*50*90/30").bets)).toEqual(["10 TOP LAK 30000", "50 TOP LAK 30000", "90 TOP LAK 30000"]);
    expect(brief(parseTicket("10*50=30 29*69=20").bets)).toEqual([
      "10 TOP LAK 30000",
      "50 TOP LAK 30000",
      "29 TOP LAK 20000",
      "69 TOP LAK 20000",
    ]);
    expect(brief(parseTicket("10*50*90\nຮູ30").bets)).toEqual(["10 TOP LAK 30000", "50 TOP LAK 30000", "90 TOP LAK 30000"]);
    expect(brief(parseTicket("10*50*90\n29*69=30").bets)).toEqual([
      "10 TOP LAK 30000",
      "50 TOP LAK 30000",
      "90 TOP LAK 30000",
      "29 TOP LAK 30000",
      "69 TOP LAK 30000",
    ]);
    expect(brief(parseTicket("10*50*90\nຫລັກ 2=5").bets)).toEqual(["210 TOP LAK 5000", "250 TOP LAK 5000", "290 TOP LAK 5000"]);
    expect(brief(parseTicket("10*50*90=30\n29*69*15*55").bets)).toEqual(
      ["10", "50", "90", "29", "69", "15", "55"].map((n) => `${n} TOP LAK 30000`),
    );

    // 50*50 ใต้เลขยังเป็นยอด บน×ล่าง และอยู่เดี่ยว ๆ ยังอ่านไม่ออก (ไม่ถือเป็นเลข 2 ตัว)
    expect(brief(parseTicket("08 48 88\n50*50").bets)).toEqual([
      "08 TOP LAK 50000",
      "08 BOTTOM LAK 50000",
      "48 TOP LAK 50000",
      "48 BOTTOM LAK 50000",
      "88 TOP LAK 50000",
      "88 BOTTOM LAK 50000",
    ]);
    expect(parseTicket("50*50").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(parseTicket("10*3=30").issues.map((i) => i.code)).toEqual(["BAD_NUMBER"]);
    expect(parseTicket("10*50*90").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
  });
});

describe("ล้าง / ລ້າງ / ลาง (พิมพ์ไม้โทแทนไม้เอกหรือไม่มีวรรณยุกต์) = ล่าง / ລ່າງ", () => {
  test("โพยเต็มในรูป: 39.69=350฿บนล้าง → 4 รายการ (บนและล่าง) รวม 1,400 บาท", () => {
    const ticket = parseTicket("39.69=350฿บนล้าง");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "39 TOP THB 350",
      "39 BOTTOM THB 350",
      "69 TOP THB 350",
      "69 BOTTOM THB 350",
    ]);
    expect(ticket.typedTotal).toBe(1400);
  });

  test("รูปแบบอื่น (ล้าง / ลา้ง / ลาง / ລ້າງ / ລາ້ງ · บน-ล่าง · ฝั่งแยก · 3 ตัวลงล่างยังรอตรวจ)", () => {
    expect(brief(parseTicket("39.69=350ล้าง").bets)).toEqual(["39 BOTTOM LAK 350000", "69 BOTTOM LAK 350000"]);
    expect(brief(parseTicket("39=350฿บนลา้ง").bets)).toEqual(["39 TOP THB 350", "39 BOTTOM THB 350"]);
    expect(brief(parseTicket("39=350฿บนลาง").bets)).toEqual(["39 TOP THB 350", "39 BOTTOM THB 350"]);
    expect(brief(parseTicket("39=350฿ลาง").bets)).toEqual(["39 BOTTOM THB 350"]);
    expect(brief(parseTicket("39=350ບົນລ້າງ").bets)).toEqual(["39 TOP LAK 350000", "39 BOTTOM LAK 350000"]);
    expect(brief(parseTicket("39=350ລາ້ງ").bets)).toEqual(["39 BOTTOM LAK 350000"]);
    expect(brief(parseTicket("39=บน30ล้าง10").bets)).toEqual(["39 TOP LAK 30000", "39 BOTTOM LAK 10000"]);
    expect(brief(parseTicket("39=2ล้าง5").bets)).toEqual(["39 BOTTOM LAK 5000"]);
    expect(parseTicket("139=350ล้าง").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
  });
});

describe("ยอดรวมที่คำว่า ລວມ / รวม อยู่ท้ายตัวเลข (560ລວມ)", () => {
  test("โพยเต็มในรูป: 41*82*84*06*47*88*15*97=70 / ==== / 560ລວມ / ອີ່ມີ່ → 8 เลข รวม 560,000 กีบตรงกัน", () => {
    const ticket = parseTicket("41*82*84*06*47*88*15*97=70\n====\n560ລວມ\nອີ່ມີ່");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual(
      ["41", "82", "84", "06", "47", "88", "15", "97"].map((n) => `${n} TOP LAK 70000`),
    );
    expect(ticket.typedTotal).toBe(560);
    expect(ticket.declaredTotal).toBe(560);
    expect(ticket.notes).toEqual(["====", "ອີ່ມີ່"]);
  });

  test("รูปแบบอื่น (ไม่มีเส้นคั่น · รวม / total · มี = · มีสกุลเงิน · ยอดไม่ตรงแจ้ง TOTAL_MISMATCH)", () => {
    for (const total of ["560ລວມ", "560 ລວມ", "560รวม", "=560ລວມ", "560.000ລວມ", "560 total", "560ລວມກີບ"]) {
      const ticket = parseTicket(`41*82*84*06*47*88*15*97=70\n${total}`);
      expect([total, ticket.issues, ticket.declaredTotal]).toEqual([total, [], 560]);
    }
    const thb = parseTicket("41.82=70\n140฿รวม");
    expect(thb.issues).toEqual([]);
    expect(brief(thb.bets)).toEqual(["41 TOP THB 70", "82 TOP THB 70"]);
    expect(thb.declaredTotal).toBe(140);

    expect(parseTicket("41*82=70\n100ລວມ").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
  });
});

describe("ຫຼັກ ซ้ำหลายตัวในชุดเดียวใช้ยอดร่วมกัน (ຫຼັກ5 ຫຼັກ2 ໂຕ 5)", () => {
  test("โพยเต็ม 10 บรรทัดในรูป → 62 รายการ รวม 655,000 กีบ (บรรทัด 2 ได้ 511/551/591 และ 211/251/291 ไม่ปนบรรทัด 1)", () => {
    const ticket = parseTicket(
      [
        "10 50 90 ໂຕ 20ຫຼັກ 5 -9 ໂຕ5",
        "11 51 91 ໂຕ 15 ຫຼັກ5 ຫຼັກ2 ໂຕ 5",
        "30 70 ໂຕ 15 ຫລັກ 4 ໂຕ 5",
        "33 73 ໂຕ 20 ຫລັກ 9 ໂຕ5",
        "13 53 93 ໂຕ 20 ຫຼັກ0 ໂຕ5",
        "22 62 ໂຕ 25  ຫລັກ 2 ໂຕ 10",
        "21 61 ໂຕ15 ຫລັກ2 ໂຕ 5",
        "00 20 60 ໂຕ 20 ຫລັກ9 ໂຕ5",
        "12-52-92 ໂຕ 15ຫຼັກ9 - 5  -2 ໂຕ5",
        "39 79 ໂຕ 20 ຫຼັກ0ໂຕ5",
      ].join("\n"),
    );
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.bets).toHaveLength(62);
    expect(ticket.typedTotal).toBe(655);
    expect(brief(ticket.bets.filter((b) => b.line === 2))).toEqual([
      "11 TOP LAK 15000",
      "51 TOP LAK 15000",
      "91 TOP LAK 15000",
      "511 TOP LAK 5000",
      "551 TOP LAK 5000",
      "591 TOP LAK 5000",
      "211 TOP LAK 5000",
      "251 TOP LAK 5000",
      "291 TOP LAK 5000",
    ]);
  });

  test("รูปแบบอื่น (3 หลักติดกัน · คั่นด้วย ກັບ/และ · แยกบรรทัด · รอยอดด้านล่าง)", () => {
    expect(brief(parseTicket("11 51=10 ຫຼັກ5 ຫຼັກ2 ຫຼັກ9 ໂຕ 5").bets)).toEqual([
      "11 TOP LAK 10000",
      "51 TOP LAK 10000",
      "511 TOP LAK 5000",
      "551 TOP LAK 5000",
      "211 TOP LAK 5000",
      "251 TOP LAK 5000",
      "911 TOP LAK 5000",
      "951 TOP LAK 5000",
    ]);
    expect(brief(parseTicket("11 51=10 ຫລັກ 5 ກັບ ຫລັກ 2 = 5").bets)).toEqual([
      "11 TOP LAK 10000",
      "51 TOP LAK 10000",
      "511 TOP LAK 5000",
      "551 TOP LAK 5000",
      "211 TOP LAK 5000",
      "251 TOP LAK 5000",
    ]);
    expect(brief(parseTicket("11 51=10\nຫຼັກ5 ຫຼັກ2 ໂຕ 5").bets)).toEqual([
      "11 TOP LAK 10000",
      "51 TOP LAK 10000",
      "511 TOP LAK 5000",
      "551 TOP LAK 5000",
      "211 TOP LAK 5000",
      "251 TOP LAK 5000",
    ]);
    expect(brief(parseTicket("11 51\nຫຼັກ5 ຫຼັກ2\nໂຕ 5").bets)).toEqual([
      "511 TOP LAK 5000",
      "551 TOP LAK 5000",
      "211 TOP LAK 5000",
      "251 TOP LAK 5000",
    ]);
  });
});

describe("= คั่นเลขทุกตัว แล้วคั่นยอดด้วย ໂຕ / ຮູ / ປ່ອງ (ไม่มี = หน้ายอด)", () => {
  test("โพยเต็มในรูป: 324=364=369=329=24=64=29=69=07=87=647=47ໂຕ10 → 12 รายการ รวม 120,000 กีบ", () => {
    const ticket = parseTicket("324=364=369=329=24=64=29=69=07=87=647=47ໂຕ10");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "324 TOP LAK 10000",
      "364 TOP LAK 10000",
      "369 TOP LAK 10000",
      "329 TOP LAK 10000",
      "24 TOP LAK 10000",
      "64 TOP LAK 10000",
      "29 TOP LAK 10000",
      "69 TOP LAK 10000",
      "07 TOP LAK 10000",
      "87 TOP LAK 10000",
      "647 TOP LAK 10000",
      "47 TOP LAK 10000",
    ]);
    expect(ticket.typedTotal).toBe(120);
  });

  test("รูปแบบอื่น (2 เลข · คำกำกับฝั่ง/สกุลเงิน · ຮູ / ປ່ອງ · ยังไม่กระทบ 32=100=200 และ 123=3ໂຕບົນ5)", () => {
    expect(brief(parseTicket("24=47ໂຕ10").bets)).toEqual(["24 TOP LAK 10000", "47 TOP LAK 10000"]);
    expect(brief(parseTicket("24=47=647 ໂຕ10ບລ").bets)).toEqual([
      "24 TOP LAK 10000",
      "24 BOTTOM LAK 10000",
      "47 TOP LAK 10000",
      "47 BOTTOM LAK 10000",
      "647 TOP LAK 10000",
    ]);
    expect(brief(parseTicket("24=47ຮູ20฿").bets)).toEqual(["24 TOP THB 20", "47 TOP THB 20"]);
    expect(brief(parseTicket("24=47ປ່ອງ5").bets)).toEqual(["24 TOP LAK 5000", "47 TOP LAK 5000"]);
    expect(brief(parseTicket("123=3ໂຕບົນ5").bets)).toEqual(["123 TOP LAK 5000"]);
    expect(parseTicket("32=100=200").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("ชื่อลูกค้าในวงเล็บท้ายยอด (10ພັນ(ເອື້ອຍຕຸ້ຍ))", () => {
  test("โพยเต็มในรูป: 511.551.591.91.51.11.10.50.90ໂຕ10ພັນ(ເອື້ອຍຕຸ້ຍ) → 9 รายการ รวม 90,000 กีบ", () => {
    const ticket = parseTicket("511.551.591.91.51.11.10.50.90ໂຕ10ພັນ(ເອື້ອຍຕຸ້ຍ)");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "511 TOP LAK 10000",
      "551 TOP LAK 10000",
      "591 TOP LAK 10000",
      "91 TOP LAK 10000",
      "51 TOP LAK 10000",
      "11 TOP LAK 10000",
      "10 TOP LAK 10000",
      "50 TOP LAK 10000",
      "90 TOP LAK 10000",
    ]);
    expect(ticket.typedTotal).toBe(90);
  });

  test("รูปแบบอื่น (ไม่มี ພັນ · มีฝั่ง/สกุลเงิน · เว้นวรรคในวงเล็บ · คำกำกับในวงเล็บ (ບລ) · คำกำกับพิมพ์ผิดในวงเล็บยังรอตรวจ)", () => {
    expect(brief(parseTicket("91.51=10(ເອື້ອຍຕຸ້ຍ)").bets)).toEqual(["91 TOP LAK 10000", "51 TOP LAK 10000"]);
    expect(brief(parseTicket("91=10ບລ(ເອື້ອຍ ຕຸ້ຍ)").bets)).toEqual(["91 TOP LAK 10000", "91 BOTTOM LAK 10000"]);
    expect(brief(parseTicket("91=20฿(แม่นก)").bets)).toEqual(["91 TOP THB 20"]);
    expect(brief(parseTicket("91=10(ບລ)").bets)).toEqual(["91 TOP LAK 10000", "91 BOTTOM LAK 10000"]);
    expect(parseTicket("91=10ພັນ(ບນ)").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(parseTicket("91=10(20)").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("+ ตัวเดียวคั่นเลขกับยอด (02+10 / 42+10 / 82+10)", () => {
  test("โพยเต็มในรูป: 02+10 / 42+10 / 82+10 → 3 รายการ รวม 30,000 กีบ", () => {
    const ticket = parseTicket("02+10\n42+10\n82+10");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "02 TOP LAK 10000",
      "42 TOP LAK 10000",
      "82 TOP LAK 10000",
    ]);
    expect(ticket.typedTotal).toBe(30);
  });

  test("รูปแบบอื่น (มีฝั่ง/สกุลเงิน · หลายเลขก่อน + · ใต้ ໂຕ ยังเป็นเลข 2 ตัว · หลาย + และ =30+30 ยังทำงานเหมือนเดิม)", () => {
    expect(brief(parseTicket("02+10ບລ\n42+20฿").bets)).toEqual([
      "02 TOP LAK 10000",
      "02 BOTTOM LAK 10000",
      "42 TOP THB 20",
    ]);
    expect(brief(parseTicket("02.42.82+10").bets)).toEqual([
      "02 TOP LAK 10000",
      "42 TOP LAK 10000",
      "82 TOP LAK 10000",
    ]);
    expect(brief(parseTicket("02+42\nໂຕ10").bets)).toEqual(["02 TOP LAK 10000", "42 TOP LAK 10000"]);
    expect(brief(parseTicket("02+42+82=10").bets)).toEqual([
      "02 TOP LAK 10000",
      "42 TOP LAK 10000",
      "82 TOP LAK 10000",
    ]);
    expect(brief(parseTicket("370=30+30").bets)).toEqual(["370 TOP LAK 30000", "370 TOP LAK 30000"]);
    expect(parseTicket("02+42+82").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
  });
});

describe("ຫລັກ ต่อท้ายในบรรทัดเดียวกันที่ไม่ระบุยอดของตัวเอง (08 48 88 ໂຕ 20 ຫລັກ9)", () => {
  test("โพยเต็มในรูป: 08 48 88 ໂຕ 20 ຫລັກ9 / 40 80 ໂຕ 15 ຫລັກ 4 ໂຕ5 → 10 รายการ รวม 160,000 กีบ", () => {
    const ticket = parseTicket("08 48 88 ໂຕ 20 ຫລັກ9\n40 80 ໂຕ 15 ຫລັກ 4 ໂຕ5");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "08 TOP LAK 20000",
      "48 TOP LAK 20000",
      "88 TOP LAK 20000",
      "908 TOP LAK 20000",
      "948 TOP LAK 20000",
      "988 TOP LAK 20000",
      "40 TOP LAK 15000",
      "80 TOP LAK 15000",
      "440 TOP LAK 5000",
      "480 TOP LAK 5000",
    ]);
    expect(ticket.typedTotal).toBe(160);
  });

  test("รูปแบบอื่น (หลายหลัก · ฿ · ບລ · ล่างยังรอตรวจ · คนละบรรทัดไม่ยืมยอด)", () => {
    expect(brief(parseTicket("08 48=20฿ ຫລັກ 9-5").bets)).toEqual([
      "08 TOP THB 20",
      "48 TOP THB 20",
      "908 TOP THB 20",
      "948 TOP THB 20",
      "508 TOP THB 20",
      "548 TOP THB 20",
    ]);
    expect(brief(parseTicket("08 48=20ບລ ຫລັກ9").bets)).toEqual([
      "08 TOP LAK 20000",
      "08 BOTTOM LAK 20000",
      "48 TOP LAK 20000",
      "48 BOTTOM LAK 20000",
      "908 TOP LAK 20000",
      "948 TOP LAK 20000",
    ]);
    expect(parseTicket("08 48=20ລ່າງ ຫລັກ9").issues.map((i) => i.code)).toEqual(["THREE_DIGIT_BOTTOM"]);
    expect(parseTicket("08 48=20\nຫລັກ9").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("วันที่ออกหวยแบบวัน.เดือน+ชื่อหวย (18.12.ລາວ) และยอดรวม ລ100 + ชื่อลูกค้า (ລ100 🅱️ ຊັນ)", () => {
  test("โพยเต็มในรูป: 18.12.ລາວ / 100-20 / 84-40 / 00-40 / ລ100 🅱️ ຊັນ → 3 รายการ รวม 100,000 กีบตรงกัน", () => {
    const ticket = parseTicket("18.12.ລາວ\n100-20\n84-40\n00-40\nລ100 🅱️ ຊັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["18.12.ລາວ"]);
    expect(brief(ticket.bets)).toEqual([
      "100 TOP LAK 20000",
      "84 TOP LAK 40000",
      "00 TOP LAK 40000",
    ]);
    expect(ticket.declaredTotal).toBe(100);
    expect(ticket.typedTotal).toBe(100);
  });

  test("รูปแบบอื่นของวันที่หวยออกและยอดรวม ລ + ชื่อลูกค้า (วันที่ไม่จริงยังรอตรวจ)", () => {
    for (const header of ["18/12 ລາວ", "18-12 ລາວ", "ລາວ 18.12", "16.12.ໄທ", "หวยลาว 18/12"]) {
      const ticket = parseTicket(`${header}\n84-40`);
      expect([header, ticket.issues]).toEqual([header, []]);
      expect(ticket.notes).toEqual([header]);
    }
    expect(parseTicket("50.12.ລາວ\n84-40").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(parseTicket("18.13.ລາວ\n84-40").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    expect(parseTicket("84-40\nລ40 ຊັນ").issues).toEqual([]);
    expect(parseTicket("84-40\nລ50 ຊັນ").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
    expect(parseTicket("84-40\nລ40ບນ").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("ເບ / ເບີ = ໂຕ (เลขละ)", () => {
  test("โพยเต็มในรูป: 06 46 86 00 60 20 / 28 68 78 38 ເບ10 → 10 รายการ รวม 100,000 กีบ", () => {
    const ticket = parseTicket("06 46 86 00 60 20\n28 68 78 38 ເບ10");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "06 TOP LAK 10000",
      "46 TOP LAK 10000",
      "86 TOP LAK 10000",
      "00 TOP LAK 10000",
      "60 TOP LAK 10000",
      "20 TOP LAK 10000",
      "28 TOP LAK 10000",
      "68 TOP LAK 10000",
      "78 TOP LAK 10000",
      "38 TOP LAK 10000",
    ]);
    expect(ticket.typedTotal).toBe(100);
  });

  test("รูปแบบอื่นของ ເບ / ເບີ (ເບີລະ · ບລ · ฿ · บรรทัดยอดเปล่า · หัวยอด)", () => {
    expect(brief(parseTicket("28 68 ເບີລະ10ບລ").bets)).toEqual([
      "28 TOP LAK 10000",
      "28 BOTTOM LAK 10000",
      "68 TOP LAK 10000",
      "68 BOTTOM LAK 10000",
    ]);
    expect(brief(parseTicket("28 68\nເບ10฿").bets)).toEqual(["28 TOP THB 10", "68 TOP THB 10"]);
    expect(brief(parseTicket("ບລ ເບີ5\n28 68").bets)).toEqual([
      "28 TOP LAK 5000",
      "28 BOTTOM LAK 5000",
      "68 TOP LAK 5000",
      "68 BOTTOM LAK 5000",
    ]);
  });
});

describe("เลขคั่นด้วย , / . แล้วปิดท้ายด้วย ..ยอด/สกุลเงิน (70,30,...,169..20/ບາດ)", () => {
  test("โพยเต็มในรูป: 70,30,01,41,81,230,370,201.241.281.229.269.669.129.169..20/ບາດ → 15 รายการ รวม 300 บาท", () => {
    const ticket = parseTicket("70,30,01,41,81,230,370,201.241.281.229.269.669.129.169..20/ບາດ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual(
      ["70", "30", "01", "41", "81", "230", "370", "201", "241", "281", "229", "269", "669", "129", "169"].map(
        (n) => `${n} TOP THB 20`,
      ),
    );
    expect(ticket.typedTotal).toBe(300);
  });

  test("รูปแบบอื่น (,,20฿ · 20ບາດ · 20/ກີບ · 200฿ · 10.000ກີບ · 25,000K)", () => {
    const commaBaht = parseTicket("12,52,92,11,51,91,751,752,452,451,,20฿");
    expect(commaBaht.issues).toEqual([]);
    expect(commaBaht.needsReview).toBe(false);
    expect(brief(commaBaht.bets)).toEqual(
      ["12", "52", "92", "11", "51", "91", "751", "752", "452", "451"].map((n) => `${n} TOP THB 20`),
    );
    expect(commaBaht.typedTotal).toBe(200);
    expect(brief(parseTicket("70,30,01..20ບາດ").bets)).toEqual(["70 TOP THB 20", "30 TOP THB 20", "01 TOP THB 20"]);
    expect(brief(parseTicket("70,30..20/ກີບ").bets)).toEqual(["70 TOP LAK 20000", "30 TOP LAK 20000"]);
    expect(brief(parseTicket("19.59.99.200฿").bets)).toEqual(["19 TOP THB 200", "59 TOP THB 200", "99 TOP THB 200"]);
    expect(brief(parseTicket("08.48.88.10.000ກີບ").bets)).toEqual([
      "08 TOP LAK 10000",
      "48 TOP LAK 10000",
      "88 TOP LAK 10000",
    ]);
    expect(brief(parseTicket("436-439-25,000Kເລກ").bets)).toEqual(["436 TOP LAK 25000", "439 TOP LAK 25000"]);
    for (const sep of [",,", "„"]) {
      const slip = parseTicket(`29,69,19,59,99,299,899,09,49,89,889${sep}20ບາດ`);
      expect(slip.issues).toEqual([]);
      expect(slip.bets).toHaveLength(11);
      expect(slip.typedTotal).toBe(220);
    }
  });
});

describe("ยอด + ພັນ / พัน / k บรรทัดท้ายโพย = ยอดรวม (14ພັນ)", () => {
  test("โพยเต็มในรูป: 37=3 / 77=3 / 26=2 / 66=2 / 23=2 / 63=2 / 14ພັນ → 6 รายการ รวม 14,000 กีบตรงกัน", () => {
    const ticket = parseTicket("37=3\n77=3\n26=2\n66=2\n23=2\n63=2\n14ພັນ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.bets).toHaveLength(6);
    expect(ticket.declaredTotal).toBe(14);
    expect(ticket.typedTotal).toBe(14);
  });

  test("รูปแบบอื่น (14พัน · 14k · 14ພ · =14ພັນ · ยอดไม่ตรงแจ้ง TOTAL_MISMATCH · บรรทัดเดียวเปล่า ๆ ยังรอตรวจ)", () => {
    for (const tail of ["14พัน", "14k", "14K", "14ພ", "=14ພັນ", "14ພັນ ຊັນ"]) {
      const ticket = parseTicket(`37=7\n77=7\n${tail}`);
      expect([tail, ticket.issues]).toEqual([tail, []]);
      expect(ticket.declaredTotal).toBe(14);
    }
    expect(parseTicket("37=7\n77=7\n20ພັນ").issues.map((i) => i.code)).toEqual(["TOTAL_MISMATCH"]);
    expect(parseTicket("14ພັນ").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("จุดหลายจุด (...) หรือ … คั่นเลขกับยอด (26...20 / 66...20)", () => {
  test("โพยเต็มในรูป: 26...20 / 66...20 → 2 รายการ รวม 40,000 กีบ", () => {
    const ticket = parseTicket("26...20\n66...20");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "26 TOP LAK 20000",
      "66 TOP LAK 20000",
    ]);
    expect(ticket.typedTotal).toBe(40);
  });

  test("รูปแบบอื่น (บรรทัดเดียว · ยอดต่างกัน · มีฝั่ง/สกุลเงิน · หลายเลขก่อน ... · … ellipsis · 26..20 สองบรรทัด)", () => {
    expect(brief(parseTicket("26...20").bets)).toEqual(["26 TOP LAK 20000"]);
    expect(brief(parseTicket("26...20\n66...10").bets)).toEqual(["26 TOP LAK 20000", "66 TOP LAK 10000"]);
    expect(brief(parseTicket("26...20ບລ").bets)).toEqual(["26 TOP LAK 20000", "26 BOTTOM LAK 20000"]);
    expect(brief(parseTicket("26.66...10฿").bets)).toEqual(["26 TOP THB 10", "66 TOP THB 10"]);
    expect(brief(parseTicket("26…20").bets)).toEqual(["26 TOP LAK 20000"]);
    expect(brief(parseTicket("26..20\n66..20").bets)).toEqual(["26 TOP LAK 20000", "66 TOP LAK 20000"]);
  });
});

describe("ยอดบน/ล่างแยกกันที่มีสกุลเงินหรือจุดคั่น (100₭ ບົນ.ລ່າງ20₭)", () => {
  test("โพยเต็มในรูป: 30.70.01.41.81=100₭ ບົນ.ລ່າງ20₭ → 10 รายการ (บน 100k + ล่าง 20k) รวม 600,000 กีบ", () => {
    const ticket = parseTicket("30.70.01.41.81=100₭ ບົນ.ລ່າງ20₭");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "30 TOP LAK 100000",
      "30 BOTTOM LAK 20000",
      "70 TOP LAK 100000",
      "70 BOTTOM LAK 20000",
      "01 TOP LAK 100000",
      "01 BOTTOM LAK 20000",
      "41 TOP LAK 100000",
      "41 BOTTOM LAK 20000",
      "81 TOP LAK 100000",
      "81 BOTTOM LAK 20000",
    ]);
    expect(ticket.typedTotal).toBe(600);
  });

  test("รูปแบบอื่น (฿ · ฝั่งนำหน้าทั้งคู่ · ฝั่งตามหลังทั้งคู่ · คนละสกุลยังรอตรวจ)", () => {
    expect(brief(parseTicket("30=100฿ ບົນ.ລ່າງ20฿").bets)).toEqual(["30 TOP THB 100", "30 BOTTOM THB 20"]);
    expect(brief(parseTicket("30=ບົນ100₭.ລ່າງ20₭").bets)).toEqual(["30 TOP LAK 100000", "30 BOTTOM LAK 20000"]);
    expect(brief(parseTicket("30=100₭ບົນ.20₭ລ່າງ").bets)).toEqual(["30 TOP LAK 100000", "30 BOTTOM LAK 20000"]);
    expect(brief(parseTicket("30=100฿ ບົນ.ລ່າງ20").bets)).toEqual(["30 TOP THB 100", "30 BOTTOM THB 20"]);
    expect(parseTicket("30=100₭ ບົນ.ລ່າງ20฿").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
  });
});

describe("วันที่ปี 3 หลัก (026 = 2026) และคำว่า ໂຄ (= ໂຕ / ປ່ອງ)", () => {
  test("รูป 1: ທບິ21/12/026 เป็นวันที่หัวโพย ไม่นับเป็นบรรทัดอ่านไม่ออก", () => {
    const ticket = parseTicket("ທບິ21/12/026\n11/51/91=5\n211/251/291=2\nລວມ21.000");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["ທບິ21/12/026"]);
    expect(brief(ticket.bets)).toEqual([
      "11 TOP LAK 5000",
      "51 TOP LAK 5000",
      "91 TOP LAK 5000",
      "211 TOP LAK 2000",
      "251 TOP LAK 2000",
      "291 TOP LAK 2000",
    ]);
    expect(ticket.declaredTotal).toBe(21);
    expect(ticket.typedTotal).toBe(21);
  });

  test("รูป 2: 40.80.16.56.96.08ໂຄ2 → ໂຄ = ໂຕ / ປ່ອງ (6 รายการ เลขละ 2,000 กีบ)", () => {
    const ticket = parseTicket("40.80.16.56.96.08ໂຄ2");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "40 TOP LAK 2000",
      "80 TOP LAK 2000",
      "16 TOP LAK 2000",
      "56 TOP LAK 2000",
      "96 TOP LAK 2000",
      "08 TOP LAK 2000",
    ]);
    expect(ticket.typedTotal).toBe(12);
  });

  test("รูป 3: ອາເສັດ.21.12.026 เป็นวันที่หัวโพย", () => {
    const ticket = parseTicket("ອາເສັດ.21.12.026\n11.51.91./5\nລວມບິນ=15");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["ອາເສັດ.21.12.026"]);
    expect(brief(ticket.bets)).toEqual([
      "11 TOP LAK 5000",
      "51 TOP LAK 5000",
      "91 TOP LAK 5000",
    ]);
    expect(ticket.declaredTotal).toBe(15);
    expect(ticket.typedTotal).toBe(15);
  });

  test("รูปแบบอื่นของ ໂຄ และวันที่ปี 0yy (ไม่แตะเลขล้วนและชื่อคน)", () => {
    expect(brief(parseTicket("40.80 ໂຄລະ 5ບລ").bets)).toEqual([
      "40 TOP LAK 5000",
      "40 BOTTOM LAK 5000",
      "80 TOP LAK 5000",
      "80 BOTTOM LAK 5000",
    ]);
    expect(brief(parseTicket("40.80\nໂຄ3").bets)).toEqual(["40 TOP LAK 3000", "80 TOP LAK 3000"]);
    // 21/12/026 เดี่ยว ๆ เป็นวันที่ · แต่ 21.12.026 ล้วน ๆ ไม่มีชื่อยังเป็นเลขแทงที่ไม่มียอด
    const standalone = parseTicket("21/12/026\n11=5");
    expect(standalone.issues).toEqual([]);
    expect(standalone.notes).toEqual(["21/12/026"]);
    expect(parseTicket("21.12.026").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
    // วันที่ไม่จริงในปฏิทิน (55/99/026) ไม่ถือเป็นวันที่
    expect(parseTicket("ທບິ55/99/026\n11=5").issues.map((i) => i.code)).toEqual(["UNREADABLE"]);
    // ชื่อคนที่มี ໂຄ ไม่โดนแปลง
    const named = parseTicket("ໂຄສິດ\n11=5");
    expect(named.notes).toEqual(["ໂຄສິດ"]);
    expect(named.issues).toEqual([]);
  });
});

describe("หัววันที่ติด ລາວ · บรรทัดต่อขึ้นต้นจุด · ขีดคู่ (--) คั่นยอด · ชื่อมีลูกน้ำหน้ายอดรวม", () => {
  test("รูป 1: ລາວ22/12/26 เป็นวันที่หัวโพย ไม่ตัด ລາວ ทิ้งจนกลายเป็นเลขไม่มีราคารอตรวจ", () => {
    const ticket = parseTicket("ລາວ22/12/26\n33=5\n73=6\n224=2\n264\n222\n262=2\n332=1\nລວມ20");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["ລາວ22/12/26"]);
    expect(ticket.bets).toHaveLength(7);
    expect(ticket.declaredTotal).toBe(20);
    expect(ticket.typedTotal).toBe(20);
  });

  test("รูป 2: .96.69=100 ขึ้นต้นด้วยจุดดึงบรรทัดเลขด้านบนมารวมยอดและเป็นเลขฐานให้ ໃສ່ຫລັກ ครบทุกตัว", () => {
    const ticket = parseTicket("06.60.90.66.99\n.96.69=100\n\nໃສ່ຫລັກ6,9ແລະ0=30");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    // 7 เลข 2 ตัว (เลขละ 100k = 700k) + 3 หลัก × 7 เลขฐาน = 21 เลข 3 ตัว (เลขละ 30k = 630k)
    expect(ticket.bets).toHaveLength(28);
    expect(ticket.typedTotal).toBe(1330);
    expect(ticket.bets.filter((b) => b.digits === 2).map((b) => b.number)).toEqual([
      "06", "60", "90", "66", "99", "96", "69",
    ]);
  });

  test("รูป 3: 39.79.13.53.93.09.49.89.00.20.60--50 → ขีดคู่ (--) คั่นยอด 50,000 กีบ", () => {
    const ticket = parseTicket("39.79.13.53.93.09.49.89.00.20.60--50");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.bets).toHaveLength(11);
    expect(ticket.bets.every((b) => b.position === "TOP" && b.amount === 50_000)).toBe(true);
    expect(ticket.typedTotal).toBe(550);

    // ขีดคู่ใช้ได้แม้ในโพยที่ใช้ขีดเดี่ยวคั่นเลข
    const mixed = parseTicket("11-51-91--20\n22-62=10");
    expect(mixed.issues).toEqual([]);
    expect(brief(mixed.bets)).toEqual([
      "11 TOP LAK 20000",
      "51 TOP LAK 20000",
      "91 TOP LAK 20000",
      "22 TOP LAK 10000",
      "62 TOP LAK 10000",
    ]);
  });

  test("รูป 4: ອ,ຄຳຫລ້າ 50 (ชื่อมีลูกน้ำนำหน้ายอดรวมบรรทัดท้าย) → 6 รายการ รวม 50,000 กีบตรงกัน", () => {
    const ticket = parseTicket("37,77=15ພ\n33,73,137,177=5ພ\nອ,ຄຳຫລ້າ 50");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["ອ,ຄຳຫລ້າ"]);
    expect(ticket.bets).toHaveLength(6);
    expect(ticket.declaredTotal).toBe(50);
    expect(ticket.typedTotal).toBe(50);
  });

  test("ประโยคนำลงท้ายด้วย เอา / ເອົາ หน้าเลขแรก (ດາວເອົາ-547-905-509-745-ໂຕລະ3000ແດ່ເດີ)", () => {
    const ticket = parseTicket("ດາວເອົາ-547-905-509-745-ໂຕລະ3000ແດ່ເດີ");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual([
      "547 TOP LAK 3000",
      "905 TOP LAK 3000",
      "509 TOP LAK 3000",
      "745 TOP LAK 3000",
    ]);
    expect(ticket.typedTotal).toBe(12);

    // รูปแบบอื่น · ไม่กระทบ เอาแต่3โต / ເອົາທັງ2-3ໂຕ / ເອົາຫລັກ
    expect(brief(parseTicket("เอา 11.51=10").bets)).toEqual(["11 TOP LAK 10000", "51 TOP LAK 10000"]);
    expect(parseTicket("เอาแต่3โต\n123=5").issues).toEqual([]);
    expect(parseTicket("11.51=10\nເອົາຫລັກ2=5").issues).toEqual([]);
  });

  test("บรรทัดเลข 3 ตัวบนสุดตรงกับวันที่งวด (22.12.26 ในงวด 22/12/2026) → นับเป็นวันที่ ไม่ใช่เลขแทง", () => {
    const drawDate = new Date("2026-12-22T00:00:00.000Z");
    const ticket = parseTicket("22.12.26\n30-100\n70-100\nລວມ:200", { drawDate });
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(ticket.notes).toEqual(["22.12.26"]);
    expect(brief(ticket.bets)).toEqual(["30 TOP LAK 100000", "70 TOP LAK 100000"]);
    expect(ticket.declaredTotal).toBe(200);
    expect(ticket.typedTotal).toBe(200);

    // รับเป็น ISO string · รองรับปี 026 · อยู่หลังบรรทัดชื่อ · ไม่ยืมยอดจากบรรทัดล่าง
    const withShareBelow = parseTicket("ສົມສີ\n22.12.026\n30.70=100", { drawDate: "2026-12-22T00:00:00.000Z" });
    expect(withShareBelow.issues).toEqual([]);
    expect(withShareBelow.notes).toEqual(["ສົມສີ", "22.12.026"]);
    expect(brief(withShareBelow.bets)).toEqual(["30 TOP LAK 100000", "70 TOP LAK 100000"]);

    // ไม่ตรงกับวันที่งวด / ไม่ระบุวันที่งวด / ไม่ได้อยู่บนสุด → ไม่นับเป็นวันที่
    expect(parseTicket("21.12.26\n30-100", { drawDate }).issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
    expect(parseTicket("22.12.26\n30-100").issues.map((i) => i.code)).toEqual(["NO_AMOUNT"]);
    expect(parseTicket("30-100\n22.12.26", { drawDate }).bets.map((b) => b.number)).toContain("22");
  });
});

describe("บรรทัดเลข 3 ตัวล้วนเว้นวรรคเหนือบรรทัด เลข=ยอด → ใช้ยอดเดียวกันทั้งชุด", () => {
  test("โพยเต็มในรูป: 011 051 091 / 111 151 191 / 226 266 / 006 046 086 / 206 246 286 =5 → 14 รายการ เลขละ 5,000 กีบ", () => {
    const ticket = parseTicket("011 051 091\n111 151 191\n226 266\n006 046 086\n206 246 286 =5");
    expect(ticket.issues).toEqual([]);
    expect(ticket.needsReview).toBe(false);
    expect(brief(ticket.bets)).toEqual(
      ["011", "051", "091", "111", "151", "191", "226", "266", "006", "046", "086", "206", "246", "286"].map(
        (n) => `${n} TOP LAK 5000`,
      ),
    );
    expect(ticket.typedTotal).toBe(70);
  });

  test("รูปแบบอื่น (แยกหลายชุด · ตัวท้ายขึ้นต้น 0 · 2 ตัวเว้นวรรคยังเป็น เลข=ยอด ตามเดิม)", () => {
    const twoGroups = parseTicket("011 051 091\n111 151 191 =5\n226 266\n006 046 086 =10");
    expect(twoGroups.issues).toEqual([]);
    expect(twoGroups.bets.filter((b) => b.amount === 5000).map((b) => b.number)).toEqual([
      "011", "051", "091", "111", "151", "191",
    ]);
    expect(twoGroups.bets.filter((b) => b.amount === 10000).map((b) => b.number)).toEqual([
      "226", "266", "006", "046", "086",
    ]);

    // ตัวท้ายขึ้นต้น 0 (เช่น 00 / 08) ไม่ใช่ยอด → ใช้ยอดบรรทัดล่าง
    const leadingZero = parseTicket("20 60 00\n01 41 81 =5");
    expect(leadingZero.issues).toEqual([]);
    expect(brief(leadingZero.bets)).toEqual(["20", "60", "00", "01", "41", "81"].map((n) => `${n} TOP LAK 5000`));

    // เลข 2 ตัวเว้นวรรค (35 50 / 32 72 50) ยังอ่านเป็น เลข=ยอด ตามเดิม
    expect(brief(parseTicket("35 50\n32=5").bets)).toEqual(["35 TOP LAK 50000", "32 TOP LAK 5000"]);
    expect(brief(parseTicket("32 72 50\n24 64 11=10").bets)).toEqual([
      "32 TOP LAK 50000",
      "72 TOP LAK 50000",
      "24 TOP LAK 10000",
      "64 TOP LAK 10000",
      "11 TOP LAK 10000",
    ]);
  });
});
