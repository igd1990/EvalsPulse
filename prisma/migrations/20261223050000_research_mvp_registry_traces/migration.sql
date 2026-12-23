-- AlterTable
ALTER TABLE "ResearchDocument" ADD COLUMN "notesJson" TEXT NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "ChatTrace" ADD COLUMN "pipeline" TEXT NOT NULL DEFAULT 'research';
ALTER TABLE "ChatTrace" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE "ChatTrace" ADD COLUMN "rewrittenQuery" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "filtersJson" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "ChatTrace" ADD COLUMN "answer" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "profileJson" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "criteriaJson" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "matrixJson" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "verificationJson" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "claimsJson" TEXT;
ALTER TABLE "ChatTrace" ADD COLUMN "gapsJson" TEXT;

-- AlterTable
ALTER TABLE "ChatFeedback" ADD COLUMN "missedConsideration" TEXT;
ALTER TABLE "ChatFeedback" ADD COLUMN "irrelevantMetric" TEXT;
ALTER TABLE "ChatFeedback" ADD COLUMN "evidenceSupport" TEXT;
ALTER TABLE "ChatFeedback" ADD COLUMN "usableForDesign" BOOLEAN;
ALTER TABLE "ChatFeedback" ADD COLUMN "wouldAnswerDifferently" TEXT;

-- CreateTable
CREATE TABLE "ChatTraceStage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "traceId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "stage" TEXT NOT NULL,
    "moduleName" TEXT NOT NULL,
    "inputSummary" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "outputJson" TEXT NOT NULL DEFAULT '{}',
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatTraceStage_traceId_fkey" FOREIGN KEY ("traceId") REFERENCES "ChatTrace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ChatTraceCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "traceId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "prompt" TEXT,
    "response" TEXT,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatTraceCall_traceId_fkey" FOREIGN KEY ("traceId") REFERENCES "ChatTrace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PaperCriterionMap" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT,
    "arxivId" TEXT NOT NULL,
    "paperVersion" TEXT,
    "criterionId" TEXT NOT NULL,
    "evidenceType" TEXT NOT NULL,
    "section" TEXT,
    "finding" TEXT NOT NULL,
    "reviewStatus" TEXT NOT NULL DEFAULT 'unreviewed',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PaperCriterionMap_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ResearchDocument" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ChatTrace_pipeline_idx" ON "ChatTrace"("pipeline");

-- CreateIndex
CREATE INDEX "ChatTraceStage_traceId_idx" ON "ChatTraceStage"("traceId");

-- CreateIndex
CREATE INDEX "ChatTraceStage_stage_idx" ON "ChatTraceStage"("stage");

-- CreateIndex
CREATE INDEX "ChatTraceCall_traceId_idx" ON "ChatTraceCall"("traceId");

-- CreateIndex
CREATE INDEX "ChatTraceCall_kind_idx" ON "ChatTraceCall"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "PaperCriterionMap_arxivId_criterionId_section_key" ON "PaperCriterionMap"("arxivId", "criterionId", "section");

-- CreateIndex
CREATE INDEX "PaperCriterionMap_criterionId_idx" ON "PaperCriterionMap"("criterionId");

-- CreateIndex
CREATE INDEX "PaperCriterionMap_arxivId_idx" ON "PaperCriterionMap"("arxivId");

-- CreateIndex
CREATE INDEX "PaperCriterionMap_reviewStatus_idx" ON "PaperCriterionMap"("reviewStatus");
