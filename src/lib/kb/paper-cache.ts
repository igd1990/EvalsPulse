import { prisma } from "@/lib/db/prisma";
import { chunkText, hashDocumentBody } from "@/lib/kb/chunker";
import { embedMissingChunks } from "@/lib/kb/embed";
import { tokenize } from "@/lib/kb/tokens";
import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { ArxivCandidate } from "@/lib/kb/arxiv-search";
import type { ArxivPaperPayload } from "@/lib/kb/arxiv-fetch";

export const CACHE_TAG = "research-cache";

export type PendingPaper = {
  candidate: ArxivCandidate;
  payload?: ArxivPaperPayload;
};

const pending: PendingPaper[] = [];

export function queuePaperCache(paper: PendingPaper): void {
  const id = paper.candidate.arxivId;
  const index = pending.findIndex((row) => row.candidate.arxivId === id);
  if (index >= 0) pending[index] = paper;
  else pending.push(paper);
}

export function takePendingPapers(): PendingPaper[] {
  return pending.splice(0, pending.length);
}

function scoreText(query: string, title: string, text: string): number {
  const terms = tokenize(query);
  if (terms.length === 0) return 0;
  const hay = `${title} ${text}`.toLowerCase();
  return terms.reduce((score, term) => score + (hay.includes(term) ? 1 : 0), 0);
}

export async function searchPaperCache(query: string, limit = 8): Promise<EvidenceHit[]> {
  const docs = await prisma.researchDocument.findMany({
    where: { tagsJson: { contains: CACHE_TAG } },
    include: { chunks: { orderBy: { chunkIndex: "asc" }, take: 4 } },
    take: 200,
  });
  const hits: EvidenceHit[] = [];
  for (const doc of docs) {
    const chunks = doc.chunks.length
      ? doc.chunks
      : doc.abstract
        ? [{ id: `${doc.id}-abstract`, chunkIndex: 0, sectionPath: "abstract", text: doc.abstract }]
        : [];
    for (const chunk of chunks) {
      const score = scoreText(query, doc.title, chunk.text);
      if (score <= 0) continue;
      hits.push({
        chunkId: chunk.id,
        documentId: doc.id,
        chunkIndex: chunk.chunkIndex,
        sectionPath: chunk.sectionPath,
        text: chunk.text,
        score,
        lexicalScore: score,
        vectorScore: 0,
        title: doc.title,
        arxivId: doc.arxivId,
        primaryUrl: doc.primaryUrl,
        year: doc.year,
        paperVersion: doc.version,
        citationKey: doc.arxivId
          ? `arXiv:${doc.arxivId}#${chunk.sectionPath ?? "chunk"}-${chunk.chunkIndex}`
          : `${doc.id}#${chunk.chunkIndex}`,
      });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

const PREFERRED_SECTION =
  /\b(method|methods|experiment|experiments|result|results|evaluation|table|analysis|finding|findings)\b/i;

export type PassageSelection = {
  hits: EvidenceHit[];
  availableSections: string[];
  extractedSections: string[];
  selectedSections: string[];
  truncated: boolean;
  fetchResult: "abstract" | "html" | "unavailable";
};

export function selectCandidatePassages(
  candidate: ArxivCandidate,
  payload?: ArxivPaperPayload,
): PassageSelection {
  const availableSections = payload?.sections?.map((section) => section.sectionPath) ?? [];
  const ranked = [...(payload?.sections ?? [])].sort((left, right) => {
    const leftScore = PREFERRED_SECTION.test(left.sectionPath) ? 1 : 0;
    const rightScore = PREFERRED_SECTION.test(right.sectionPath) ? 1 : 0;
    return rightScore - leftScore;
  });
  const chosen = ranked.slice(0, 4);
  const passages: Array<{ sectionPath: string; text: string; truncated: boolean }> = [];
  if (candidate.abstract) {
    passages.push({ sectionPath: "abstract", text: candidate.abstract, truncated: false });
  }
  if (chosen.length) {
    for (const section of chosen) {
      passages.push({
        sectionPath: section.sectionPath,
        text: section.text.slice(0, 1800),
        truncated: section.text.length > 1800,
      });
    }
  } else if (payload?.fullText) {
    passages.push({
      sectionPath: "full_text",
      text: payload.fullText.slice(0, 1800),
      truncated: payload.fullText.length > 1800,
    });
  }
  const hits = passages.map((passage, index) => ({
    chunkId: `live:${candidate.arxivId}:${index}`,
    documentId: `live:${candidate.arxivId}`,
    chunkIndex: index,
    sectionPath: passage.sectionPath,
    text: passage.text,
    score: 80 - index,
    lexicalScore: 10 - index,
    vectorScore: 0,
    title: candidate.title,
    arxivId: candidate.arxivId,
    primaryUrl: candidate.primaryUrl,
    year: candidate.publishedAt ? candidate.publishedAt.getUTCFullYear() : null,
    paperVersion: candidate.version,
    citationKey: `arXiv:${candidate.arxivId}#${passage.sectionPath}-${index}`,
  }));
  return {
    hits,
    availableSections,
    extractedSections: chosen.map((section) => section.sectionPath),
    selectedSections: passages.map((passage) => passage.sectionPath),
    truncated: passages.some((passage) => passage.truncated),
    fetchResult: payload?.sections?.length ? "html" : candidate.abstract ? "abstract" : "unavailable",
  };
}

export function hitsFromCandidate(
  candidate: ArxivCandidate,
  payload?: ArxivPaperPayload,
): EvidenceHit[] {
  return selectCandidatePassages(candidate, payload).hits;
}

async function persistPaper(paper: PendingPaper): Promise<void> {
  const candidate = paper.candidate;
  const payload = paper.payload;
  const canStoreFullText = candidate.sourcePermission === "open" && Boolean(payload?.fullText);
  const abstract = payload?.abstract || candidate.abstract;
  const fullText = canStoreFullText ? payload?.fullText ?? null : null;
  const sections = canStoreFullText ? payload?.sections ?? [] : [];
  const externalKey = `arxiv:${candidate.arxivId}`;
  const existing = await prisma.researchDocument.findUnique({
    where: { externalKey },
    select: { id: true, tagsJson: true, contentLevel: true },
  });
  if (existing && !existing.tagsJson.includes(CACHE_TAG) && existing.contentLevel === "full_text") {
    return;
  }

  const sectionChunks =
    sections.length > 0
      ? sections.flatMap((section) => chunkText(section.text, { sectionPath: section.sectionPath }))
      : fullText
        ? chunkText(fullText, { sectionPath: "full_text" })
        : [];
  const chunks = [
    ...chunkText(abstract || candidate.title, { sectionPath: "abstract" }),
    ...sectionChunks,
  ].map((chunk, index) => ({ ...chunk, chunkIndex: index }));

  const data = {
    arxivId: candidate.arxivId,
    externalKey,
    version: payload?.version ?? candidate.version,
    title: payload?.title || candidate.title,
    authorsJson: JSON.stringify(payload?.authors ?? candidate.authors),
    abstract: abstract || null,
    year: candidate.publishedAt ? candidate.publishedAt.getUTCFullYear() : null,
    primaryUrl: candidate.primaryUrl,
    pdfUrl: payload?.pdfUrl ?? `https://arxiv.org/pdf/${candidate.arxivId}.pdf`,
    htmlUrl: payload?.htmlUrl ?? `https://ar5iv.labs.arxiv.org/html/${candidate.arxivId}`,
    sourceKind: "arxiv",
    sourcePermission: candidate.sourcePermission,
    contentLevel: fullText ? payload?.contentLevel ?? "partial" : "abstract_only",
    ingestStatus: "chunked",
    extractionQuality: payload?.extractionQuality ?? "medium",
    extractionNotes: fullText
      ? payload?.extractionNotes ?? "cached full text"
      : "cached abstract; full text not stored",
    contentHash: hashDocumentBody([abstract, fullText ?? ""].filter(Boolean).join("\n\n")),
    tagsJson: JSON.stringify([CACHE_TAG, "evals"]),
  };

  const saved = existing
    ? await prisma.researchDocument.update({ where: { id: existing.id }, data })
    : await prisma.researchDocument.create({ data });
  await prisma.documentChunk.deleteMany({ where: { documentId: saved.id } });
  if (chunks.length > 0) {
    await prisma.documentChunk.createMany({
      data: chunks.map((chunk) => ({
        documentId: saved.id,
        chunkIndex: chunk.chunkIndex,
        sectionPath: chunk.sectionPath,
        text: chunk.text,
        tokenCount: chunk.tokenCount,
        contentHash: chunk.contentHash,
        chunkerVersion: chunk.chunkerVersion,
      })),
    });
  }
}

export async function flushPaperCache(papers = takePendingPapers()): Promise<number> {
  let written = 0;
  for (const paper of papers) {
    await persistPaper(paper);
    written += 1;
  }
  if (written > 0) await embedMissingChunks();
  return written;
}

export async function warmResearchCacheFromFeed(): Promise<number> {
  const items = await prisma.item.findMany({
    where: { sourceId: "arxiv", summary: { not: null } },
    select: {
      externalId: true,
      title: true,
      url: true,
      summary: true,
      publishedAt: true,
    },
    take: 200,
  });
  let warmed = 0;
  for (const item of items) {
    const arxivId = item.externalId.replace(/v\d+$/i, "");
    if (!/^\d{4}\.\d{4,5}$/.test(arxivId) || !item.summary) continue;
    const existing = await prisma.researchDocument.findUnique({
      where: { externalKey: `arxiv:${arxivId}` },
      select: { id: true },
    });
    if (existing) continue;
    await persistPaper({
      candidate: {
        arxivId,
        title: item.title,
        abstract: item.summary,
        authors: [],
        publishedAt: item.publishedAt,
        version: null,
        primaryUrl: item.url.startsWith("http") ? item.url : `https://arxiv.org/abs/${arxivId}`,
        licenseUrl: null,
        sourcePermission: "unknown",
      },
    });
    warmed += 1;
  }
  if (warmed > 0) await embedMissingChunks();
  return warmed;
}
