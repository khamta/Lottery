-- CreateEnum
CREATE TYPE "AiProviderType" AS ENUM ('CLAUDE', 'OLLAMA');

-- AlterTable
ALTER TABLE "dealers" ADD COLUMN     "ocrAccountId" TEXT,
ADD COLUMN     "ocrStrongAccountId" TEXT;

-- CreateTable
CREATE TABLE "ai_accounts" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider" "AiProviderType" NOT NULL,
    "apiKey" TEXT NOT NULL,
    "host" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 10,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "pausedUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_accounts_name_key" ON "ai_accounts"("name");

-- CreateIndex
CREATE INDEX "ai_accounts_provider_enabled_priority_idx" ON "ai_accounts"("provider", "enabled", "priority");

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_ocrAccountId_fkey" FOREIGN KEY ("ocrAccountId") REFERENCES "ai_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_ocrStrongAccountId_fkey" FOREIGN KEY ("ocrStrongAccountId") REFERENCES "ai_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
