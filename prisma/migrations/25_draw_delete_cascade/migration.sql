-- ลบงวด (draws) → ลบโพย (tickets) และรายการแทง (bets) ของงวดนั้นตามอัตโนมัติในระดับ DB ด้วย
-- (รวมถึง ticket_images และ ticket_reads ที่ผูก cascade กับ tickets อยู่แล้ว)

-- DropForeignKey
ALTER TABLE "bets" DROP CONSTRAINT IF EXISTS "bets_drawId_fkey";

-- DropForeignKey
ALTER TABLE "tickets" DROP CONSTRAINT IF EXISTS "tickets_drawId_fkey";

-- AddForeignKey
ALTER TABLE "bets" ADD CONSTRAINT "bets_drawId_fkey" FOREIGN KEY ("drawId") REFERENCES "draws"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_drawId_fkey" FOREIGN KEY ("drawId") REFERENCES "draws"("id") ON DELETE CASCADE ON UPDATE CASCADE;
