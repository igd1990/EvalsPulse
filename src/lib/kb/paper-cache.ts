import { prisma } from "@/lib/db/prisma";
import { chunkText, hashDocumentBody } from "@/lib/kb/chunker";
import { embedMissingChunks } from "@/lib/kb/embed";
import { tokenize } from "@/lib/kb/tokens";
import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { ArxivCandidate } from "@/lib/kb/arxiv-search";
import { classifyText, isFinding, type PhenomenonFocus } from "@/lib/research/phenomenon";
import type { ArxivPaperPayload } from "@/lib/kb/arxiv-fetch";
import {
  extractionNotesIndicateAr5iv,
  gateScientificSections,
  textContainsCatalogueMarkers,
} from "@/lib/kb/arxiv-extract";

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

const MAX_HITS_PER_PAPER = 4;
const FINDING_BONUS = 10;

export async function searchPaperCache(
  query: string,
  limit = 8,
  focus: PhenomenonFocus | null = null,
): Promise<EvidenceHit[]> {
  const docs = await prisma.researchDocument.findMany({
    where: { tagsJson: { contains: CACHE_TAG } },
    include: { chunks: { orderBy: { chunkIndex: "asc" } } },
    take: 200,
  });
  const hits: EvidenceHit[] = [];
  for (const doc of docs) {
    const chunks = doc.chunks.length
      ? doc.chunks
      : doc.abstract
        ? [{ id: `${doc.id}-abstract`, chunkIndex: 0, sectionPath: "abstract", text: doc.abstract }]
        : [];
    const found: EvidenceHit[] = [];
    for (const chunk of chunks) {
      const lexical = scoreText(query, doc.title, chunk.text);
      if (lexical <= 0) continue;
      const rated = focus ? classifyText({ title: doc.title, sectionPath: chunk.sectionPath, text: chunk.text }, focus) : null;
      const score = lexical + (isFinding(rated?.fit) ? FINDING_BONUS : 0);
      found.push({
        chunkId: chunk.id,
        documentId: doc.id,
        chunkIndex: chunk.chunkIndex,
        sectionPath: chunk.sectionPath,
        text: chunk.text,
        score,
        lexicalScore: lexical,
        vectorScore: 0,
        title: doc.title,
        arxivId: doc.arxivId,
        primaryUrl: doc.primaryUrl,
        year: doc.year,
        paperVersion: doc.version,
        citationKey: doc.arxivId
          ? `arXiv:${doc.arxivId}#${chunk.sectionPath ?? "chunk"}-${chunk.chunkIndex}`
          : `${doc.id}#${chunk.chunkIndex}`,
        contentLevel: doc.contentLevel,
      });
    }
    hits.push(...found.sort((a, b) => b.score - a.score).slice(0, MAX_HITS_PER_PAPER));
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Rebuilds the search result for a stored paper, so its full text can be requested by id. */
export async function loadCachedCandidate(arxivId: string): Promise<ArxivCandidate | null> {
  const doc = await prisma.researchDocument.findFirst({ where: { arxivId } });
  if (!doc) return null;
  return {
    arxivId,
    title: doc.title,
    abstract: doc.abstract ?? "",
    authors: JSON.parse(doc.authorsJson) as string[],
    publishedAt: doc.year ? new Date(Date.UTC(doc.year, 0, 1)) : null,
    version: doc.version,
    primaryUrl: doc.primaryUrl,
    licenseUrl: null,
    sourcePermission: doc.sourcePermission as ArxivCandidate["sourcePermission"],
  };
}

import { selectCandidatePassages, type PassageSelection } from "@/lib/kb/paper-passages";

export { selectCandidatePassages, type PassageSelection };

export function hitsFromCandidate(
  candidate: ArxivCandidate,
  payload?: ArxivPaperPayload,
): EvidenceHit[] {
  return selectCandidatePassages(candidate, payload).hits;
}

async function storedChunksHaveCatalogueMarkers(documentId: string): Promise<boolean> {
  const chunks = await prisma.documentChunk.findMany({
    where: { documentId },
    select: { text: true, sectionPath: true },
    take: 32,
  });
  return chunks.some(
    (chunk) =>
      textContainsCatalogueMarkers(chunk.text) ||
      (chunk.sectionPath ? textContainsCatalogueMarkers(chunk.sectionPath) : false),
  );
}

async function persistPaper(paper: PendingPaper): Promise<void> {
  const candidate = paper.candidate;
  const payload = paper.payload;
  const gatedSections = payload?.sections?.length
    ? gateScientificSections([...payload.sections])
    : [];
  const hasScientificFullText =
    Boolean(payload?.fullText) &&
    gatedSections.length > 0 &&
    payload?.fetchResult !== "abstract" &&
    payload?.contentLevel !== "abstract_only";
  const canStoreFullText =
    candidate.sourcePermission === "open" && hasScientificFullText;
  const abstract = payload?.abstract || candidate.abstract;
  const fullText = canStoreFullText ? payload?.fullText ?? null : null;
  const sections = canStoreFullText ? gatedSections : [];
  const externalKey = `arxiv:${candidate.arxivId}`;
  const existing = await prisma.researchDocument.findUnique({
    where: { externalKey },
    select: { id: true, tagsJson: true, contentLevel: true, extractionNotes: true },
  });
  if (existing && !existing.tagsJson.includes(CACHE_TAG) && existing.contentLevel === "full_text") {
    const staleSeed =
      (await storedChunksHaveCatalogueMarkers(existing.id)) ||
      extractionNotesIndicateAr5iv(existing.extractionNotes);
    if (!staleSeed) return;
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
    htmlUrl: payload?.htmlUrl ?? `https://arxiv.org/html/${candidate.arxivId}`,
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
