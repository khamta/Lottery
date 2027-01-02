import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { findAccess } from "@/lottery/access";
import { formatTrainingJsonl, type ExportFormat } from "@/lottery/ai-training";
import { requireDealerId } from "@/lottery/dealer";

/**
 * ดาวน์โหลดชุดข้อมูลฝึก AI เป็นไฟล์ JSONL สำหรับนำไป Fine-tune โมเดลของตัวเอง
 *   ?format=messages (ค่าเริ่มต้น: ChatML vision standard) | raw (ข้อมูลดิบ)
 *   ?onlyCorrected=1 (เฉพาะใบที่คนต้องแก้จากที่ AI อ่าน)
 */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401 });
  const access = await findAccess(session.user.id);
  if (!access) return new Response(null, { status: 403 });

  let dealerId: string;
  try {
    dealerId = await requireDealerId(session.user.id);
  } catch {
    return new Response(null, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const format: ExportFormat = searchParams.get("format") === "raw" ? "raw" : "messages";
  const onlyCorrected = searchParams.get("onlyCorrected") === "1";

  const samples = await prisma.aiTrainingSample.findMany({
    where: {
      dealerId,
      ...(onlyCorrected ? { wasCorrected: true } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      imagePath: true,
      mimeType: true,
      aiText: true,
      aiModel: true,
      groundTruth: true,
      wasCorrected: true,
      accuracy: true,
      note: true,
      senderName: true,
      createdAt: true,
    },
  });

  const body = formatTrainingJsonl(samples, format);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `ai-training-${format}-${stamp}.jsonl`;

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
