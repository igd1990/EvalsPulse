-- CreateTable
CREATE TABLE "ResearchDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT,
    "arxivId" TEXT,
    "doi" TEXT,
    "externalKey" TEXT NOT NULL,
    "version" TEXT,
    "title" TEXT NOT NULL,
    "authorsJson" TEXT NOT NULL DEFAULT '[]',
    "abstract" TEXT,
    "year" INTEGER,
    "venue" TEXT,
    "primaryUrl" TEXT NOT NULL,
    "pdfUrl" TEXT,
    "htmlUrl" TEXT,
    "sourceKind" TEXT NOT NULL,
    "sourcePermission" TEXT NOT NULL DEFAULT 'unknown',
    "contentLevel" TEXT NOT NULL DEFAULT 'abstract_only',
    "ingestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "ingestStatus" TEXT NOT NULL DEFAULT 'pending',
    "extractionQuality" TEXT,
    "extractionNotes" TEXT,
    "contentHash" TEXT,
    "tagsJson" TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT "ResearchDocument_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DocumentChunk" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "sectionPath" TEXT,
    "pageStart" INTEGER,
    "pageEnd" INTEGER,
    "text" TEXT NOT NULL,
    "tokenCount" INTEGER,
    "contentHash" TEXT NOT NULL,
    "chunkerVersion" TEXT NOT NULL,
    "extractionQuality" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ResearchDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ResearchDocument_itemId_key" ON "ResearchDocument"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchDocument_externalKey_key" ON "ResearchDocument"("externalKey");

-- CreateIndex
CREATE INDEX "ResearchDocument_arxivId_idx" ON "ResearchDocument"("arxivId");

-- CreateIndex
CREATE INDEX "ResearchDocument_doi_idx" ON "ResearchDocument"("doi");

-- CreateIndex
CREATE INDEX "ResearchDocument_ingestedAt_idx" ON "ResearchDocument"("ingestedAt");

-- CreateIndex
CREATE INDEX "ResearchDocument_ingestStatus_idx" ON "ResearchDocument"("ingestStatus");

-- CreateIndex
CREATE INDEX "DocumentChunk_documentId_idx" ON "DocumentChunk"("documentId");

-- CreateIndex
CREATE INDEX "DocumentChunk_contentHash_idx" ON "DocumentChunk"("contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChunk_documentId_chunkIndex_key" ON "DocumentChunk"("documentId", "chunkIndex");
