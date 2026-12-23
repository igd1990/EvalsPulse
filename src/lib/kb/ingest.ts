import { prisma } from "@/lib/db/prisma";
import { fetchArxivPaper } from "@/lib/kb/arxiv-fetch";
import { chunkText, hashDocumentBody } from "@/lib/kb/chunker";
import { SEED_CORPUS, type SeedPaper } from "@/lib/kb/seed-corpus";

export type KbIngestResult = {
  arxivId: string;
  status: "upserted" | "failed";
  documentId?: string;
  chunks?: number;
  contentLevel?: string;
  error?: string;
};

async function linkFeedItem(arxivId: string, absUrl: string): Promise<string | null> {
  const byExternal = await prisma.item.findFirst({
    where: { sourceId: "arxiv", externalId: arxivId },
    select: { id: true },
  });
  if (byExternal) return byExternal.id;
  const byUrl = await prisma.item.findUnique({
    where: { url: absUrl },
    select: { id: true },
  });
  return byUrl?.id ?? null;
}

export async function ingestSeedPaper(paper: SeedPaper): Promise<KbIngestResult> {
  try {
    const payload = await fetchArxivPaper(paper.arxivId, {
      preferFullText: paper.preferFullText,
    });
    const externalKey = `arxiv:${payload.arxivId}`;
    const bodyForHash = [payload.abstract, payload.fullText ?? ""]
      .filter(Boolean)
      .join("\n\n");
    const contentHash = hashDocumentBody(bodyForHash);
    const itemId = await linkFeedItem(payload.arxivId, payload.primaryUrl);

    const chunks = [
      ...chunkText(payload.abstract || paper.title, { sectionPath: "abstract" }),
      ...(payload.fullText
        ? chunkText(payload.fullText, { sectionPath: "full_text" })
        : []),
    ].map((c, i) => ({ ...c, chunkIndex: i }));

    const doc = await prisma.$transaction(async (tx) => {
      const existing = await tx.researchDocument.findUnique({
        where: { externalKey },
        select: { id: true },
      });

      const data = {
        itemId,
        arxivId: payload.arxivId,
        externalKey,
        version: payload.version,
        title: payload.title || paper.title,
        authorsJson: JSON.stringify(payload.authors),
        abstract: payload.abstract || null,
        year: paper.year,
        primaryUrl: payload.primaryUrl,
        pdfUrl: payload.pdfUrl,
        htmlUrl: payload.htmlUrl,
        sourceKind: "arxiv",
        sourcePermission: "open",
        contentLevel: payload.contentLevel,
        ingestStatus: "chunked",
        extractionQuality: payload.extractionQuality,
        extractionNotes: payload.extractionNotes,
        contentHash,
        tagsJson: JSON.stringify(["seed", "evals", paper.why]),
      };

      const saved = existing
        ? await tx.researchDocument.update({
            where: { id: existing.id },
            data,
          })
        : await tx.researchDocument.create({ data });

      await tx.documentChunk.deleteMany({ where: { documentId: saved.id } });
      if (chunks.length > 0) {
        await tx.documentChunk.createMany({
          data: chunks.map((c) => ({
            documentId: saved.id,
            chunkIndex: c.chunkIndex,
            sectionPath: c.sectionPath,
            text: c.text,
            tokenCount: c.tokenCount,
            contentHash: c.contentHash,
            chunkerVersion: c.chunkerVersion,
            extractionQuality: payload.extractionQuality,
          })),
        });
      }
      return saved;
    });

    return {
      arxivId: paper.arxivId,
      status: "upserted",
      documentId: doc.id,
      chunks: chunks.length,
      contentLevel: payload.contentLevel,
    };
  } catch (err) {
    return {
      arxivId: paper.arxivId,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function ingestSeedCorpus(options?: {
  limit?: number;
  arxivIds?: string[];
}): Promise<KbIngestResult[]> {
  let papers = SEED_CORPUS;
  if (options?.arxivIds?.length) {
    const set = new Set(options.arxivIds);
    papers = papers.filter((p) => set.has(p.arxivId));
  }
  if (options?.limit && options.limit > 0) {
    papers = papers.slice(0, options.limit);
  }

  const results: KbIngestResult[] = [];
  for (const paper of papers) {
    results.push(await ingestSeedPaper(paper));
    // Be polite to arXiv / ar5iv
    await new Promise((r) => setTimeout(r, 350));
  }
  return results;
}

export async function kbStats() {
  const [documents, chunks, embedded] = await Promise.all([
    prisma.researchDocument.count(),
    prisma.documentChunk.count(),
    prisma.documentChunk.count({ where: { embeddingJson: { not: null } } }),
  ]);
  return { documents, chunks, embedded };
}
