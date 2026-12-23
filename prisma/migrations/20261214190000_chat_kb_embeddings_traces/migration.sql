-- AlterTable
ALTER TABLE "DocumentChunk" ADD COLUMN "embeddingJson" TEXT;
ALTER TABLE "DocumentChunk" ADD COLUMN "embeddingModel" TEXT;
ALTER TABLE "DocumentChunk" ADD COLUMN "embeddedAt" DATETIME;

-- CreateIndex
CREATE INDEX "DocumentChunk_embeddingModel_idx" ON "DocumentChunk"("embeddingModel");

-- CreateTable
CREATE TABLE "ChatSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "visitorHash" TEXT
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatMessage_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ChatTrace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "retrievalQuery" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "model" TEXT,
    "retrievalMode" TEXT NOT NULL,
    "retrieveMs" INTEGER NOT NULL,
    "generateMs" INTEGER NOT NULL,
    "evidenceJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatTrace_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ChatFeedback" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "traceId" TEXT,
    "helpful" BOOLEAN NOT NULL,
    "comment" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatFeedback_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ChatMessage_sessionId_idx" ON "ChatMessage"("sessionId");

-- CreateIndex
CREATE INDEX "ChatTrace_sessionId_idx" ON "ChatTrace"("sessionId");

-- CreateIndex
CREATE INDEX "ChatTrace_createdAt_idx" ON "ChatTrace"("createdAt");

-- CreateIndex
CREATE INDEX "ChatFeedback_sessionId_idx" ON "ChatFeedback"("sessionId");

-- CreateIndex
CREATE INDEX "ChatFeedback_traceId_idx" ON "ChatFeedback"("traceId");
