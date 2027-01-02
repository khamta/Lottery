-- CreateTable
CREATE TABLE "ai_training_samples" (
    "id" TEXT NOT NULL,
    "dealerId" TEXT NOT NULL,
    "ticketId" TEXT,
    "groupId" TEXT,
    "customerId" TEXT,
    "senderId" TEXT,
    "senderName" TEXT,
    "imagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "aiText" TEXT NOT NULL DEFAULT '',
    "aiModel" TEXT,
    "groundTruth" TEXT NOT NULL,
    "wasCorrected" BOOLEAN NOT NULL DEFAULT false,
    "accuracy" INTEGER NOT NULL DEFAULT 100,
    "useInPrompt" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_training_samples_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_training_samples_ticketId_key" ON "ai_training_samples"("ticketId");

-- CreateIndex
CREATE INDEX "ai_training_samples_dealerId_useInPrompt_wasCorrected_updat_idx" ON "ai_training_samples"("dealerId", "useInPrompt", "wasCorrected", "updatedAt");

-- CreateIndex
CREATE INDEX "ai_training_samples_dealerId_customerId_useInPrompt_updated_idx" ON "ai_training_samples"("dealerId", "customerId", "useInPrompt", "updatedAt");

-- CreateIndex
CREATE INDEX "ai_training_samples_dealerId_senderId_useInPrompt_updatedAt_idx" ON "ai_training_samples"("dealerId", "senderId", "useInPrompt", "updatedAt");

-- CreateIndex
CREATE INDEX "ai_training_samples_dealerId_groupId_useInPrompt_updatedAt_idx" ON "ai_training_samples"("dealerId", "groupId", "useInPrompt", "updatedAt");

-- AddForeignKey
ALTER TABLE "ai_training_samples" ADD CONSTRAINT "ai_training_samples_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_training_samples" ADD CONSTRAINT "ai_training_samples_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
