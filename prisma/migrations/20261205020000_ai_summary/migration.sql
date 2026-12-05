-- AlterTable
ALTER TABLE "Item" ADD COLUMN "aiSummary" TEXT;
ALTER TABLE "Item" ADD COLUMN "aiSummarizedAt" DATETIME;

-- CreateIndex
CREATE INDEX "Item_aiSummarizedAt_idx" ON "Item"("aiSummarizedAt");
