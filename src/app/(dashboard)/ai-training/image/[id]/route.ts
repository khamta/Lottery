import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { findAccess, ownerScope } from "@/lottery/access";
import { readTicketImage } from "@/lottery/image-store";

const SAFE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** เสิร์ฟรูปของตัวอย่างฝึก AI — ตรวจสิทธิ์ตามแม่หวยเหมือน /tickets/image/[id] */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401 });
  const access = await findAccess(session.user.id);
  if (!access) return new Response(null, { status: 403 });

  const { id } = await params;
  const sample = await prisma.aiTrainingSample.findFirst({
    where: { id, dealer: ownerScope(access) },
    select: { imagePath: true, mimeType: true },
  });
  const stored = sample ? await readTicketImage(sample.imagePath) : null;
  if (!sample || !stored) return new Response(null, { status: 404 });

  return new Response(new Uint8Array(stored), {
    headers: {
      "Content-Type": SAFE_TYPES.has(sample.mimeType) ? sample.mimeType : "application/octet-stream",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
