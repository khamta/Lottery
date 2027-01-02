/**
 * ฟังก์ชันคำนวณความแม่นยำของ AI (client-safe — ไม่มี dependency ฝั่ง server/Node.js)
 */

/** ตัดบรรทัดว่างและช่องว่างหัวท้ายเพื่อเปรียบเทียบข้อความโพยอย่างยุติธรรม */
export function normalizeSlipLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * เทียบผลที่ AI อ่าน (`aiText`) กับข้อความที่คนตรวจยืนยันแล้ว (`groundTruth`)
 * - wasCorrected = true เมื่อข้อความไม่ตรงกัน
 * - accuracy = สัดส่วนบรรทัดที่ตรงกัน (0–100) แบบ multiset F1-like (2 * matched / (ai + truth))
 */
export function computeSlipAccuracy(aiText: string, groundTruth: string): { wasCorrected: boolean; accuracy: number } {
  const aiLines = normalizeSlipLines(aiText);
  const truthLines = normalizeSlipLines(groundTruth);

  if (truthLines.length === 0) {
    return { wasCorrected: aiLines.length > 0, accuracy: aiLines.length === 0 ? 100 : 0 };
  }
  if (aiLines.length === 0) {
    return { wasCorrected: true, accuracy: 0 };
  }

  const exactMatch =
    aiLines.length === truthLines.length && aiLines.every((line, index) => line === truthLines[index]);
  if (exactMatch) {
    return { wasCorrected: false, accuracy: 100 };
  }

  const truthCounts = new Map<string, number>();
  for (const line of truthLines) {
    truthCounts.set(line, (truthCounts.get(line) ?? 0) + 1);
  }

  let matched = 0;
  for (const line of aiLines) {
    const count = truthCounts.get(line) ?? 0;
    if (count > 0) {
      matched++;
      truthCounts.set(line, count - 1);
    }
  }

  const accuracy = Math.round(((2 * matched) / (aiLines.length + truthLines.length)) * 100);
  return { wasCorrected: true, accuracy: Math.min(99, Math.max(0, accuracy)) };
}
