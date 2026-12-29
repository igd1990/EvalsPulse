import { prisma } from "@/lib/db/prisma";
import { fetchArxivPaper } from "@/lib/kb/arxiv-fetch";
import { gateScientificSections } from "@/lib/kb/arxiv-extract";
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

    const gatedSections = gateScientificSections([...payload.sections]);
    const useFullTextChunks =
      gatedSections.length > 0 &&
      payload.fetchResult !== "abstract" &&
      payload.contentLevel !== "abstract_only";
    const sectionChunks = useFullTextChunks
      ? gatedSections.flatMap((section) =>
          chunkText(section.text, { sectionPath: section.sectionPath }),
        )
      : [];
    const chunks = [
      ...chunkText(payload.abstract || paper.title, { sectionPath: "abstract" }),
      ...sectionChunks,
    ].map((c, i) => ({ ...c, chunkIndex: i }));
    const notes = extractPaperNotes(payload.abstract, payload.fullText);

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
        sourcePermission: payload.sourcePermission === "unknown" ? "open" : payload.sourcePermission,
        contentLevel: payload.contentLevel,
        ingestStatus: "chunked",
        extractionQuality: payload.extractionQuality,
        extractionNotes: payload.extractionNotes,
        contentHash,
        tagsJson: JSON.stringify(["seed", "evals", paper.why]),
        notesJson: JSON.stringify(notes),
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
    // Be polite to arXiv
    await new Promise((r) => setTimeout(r, 1200));
  }
  return results;
}

function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].replace(/\s+/g, " ").trim().slice(0, 280);
  }
  return null;
}

/** Best-effort structured notes from abstract/full text. Empty fields stay null. */
export function extractPaperNotes(abstract: string | null, fullText: string | null) {
  const text = `${abstract ?? ""}\n${fullText ?? ""}`;
  return {
    evaluation_objective: firstMatch(text, [
      /we (?:evaluate|study|measure|investigate) ([^.]{12,180})/i,
    ]),
    target: firstMatch(text, [/evaluat(?:e|ing) ([^.]{8,120})/i]),
    evaluator: firstMatch(text, [/\b(LLM[- ]as[- ]a[- ]judge|GPT-4|judges?)\b/i]),
    metrics: firstMatch(text, [/\b(accuracy|agreement|precision|recall|kappa|faithfulness)[^.]{0,80}/i]),
    datasets: firstMatch(text, [/\b([A-Z][A-Za-z0-9-]{2,}(?:QA|Bar|Bench|Truth))\b/]),
    models: firstMatch(text, [/\b(GPT-4|GPT-3\.5|Claude|Llama)[^.]{0,60}/i]),
    protocol: firstMatch(text, [/\b(pairwise|pointwise|rubric|human evaluation)[^.]{0,80}/i]),
    results: firstMatch(text, [/\b(we find|results show|we discover) ([^.]{12,180})/i]),
    limitations: firstMatch(text, [/\b(limitation|however) ([^.]{12,180})/i]),
  };
}

export async function kbStats() {
  const [documents, chunks, embedded] = await Promise.all([
    prisma.researchDocument.count(),
    prisma.documentChunk.count(),
    prisma.documentChunk.count({ where: { embeddingJson: { not: null } } }),
  ]);
  return { documents, chunks, embedded };
}
