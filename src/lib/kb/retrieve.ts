import { prisma } from "@/lib/db/prisma";

export type EvidenceHit = {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  sectionPath: string | null;
  text: string;
  score: number;
  title: string;
  arxivId: string | null;
  primaryUrl: string;
  year: number | null;
  citationKey: string;
};

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "is",
  "are",
  "be",
  "as",
  "by",
  "with",
  "that",
  "this",
  "from",
  "it",
  "its",
  "how",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "do",
  "does",
  "did",
  "can",
  "could",
  "should",
  "would",
  "about",
  "into",
  "over",
  "under",
  "than",
  "then",
  "them",
  "they",
  "we",
  "you",
  "your",
  "our",
  "their",
]);

export function tokenize(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9.\-\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function scoreText(text: string, title: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const hay = text.toLowerCase();
  const titleHay = title.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (titleHay.includes(term)) score += 4;
    const matches = hay.split(term).length - 1;
    if (matches > 0) score += Math.min(6, matches) * 2;
    // Light prefix boost for arXiv-like ids
    if (/^\d{4}\.\d{4,5}$/.test(term) && hay.includes(term)) score += 8;
  }
  return score;
}

/**
 * Lexical retrieval over DocumentChunk (Week 1 — embeddings/pgvector later).
 * Exit criterion: return ranked evidence before any LLM call.
 */
export async function retrieveEvidence(
  query: string,
  options: { limit?: number; minScore?: number } = {},
): Promise<EvidenceHit[]> {
  const limit = options.limit ?? 8;
  const minScore = options.minScore ?? 2;
  const terms = tokenize(query);
  if (terms.length === 0) return [];

  const chunks = await prisma.documentChunk.findMany({
    include: {
      document: {
        select: {
          id: true,
          title: true,
          arxivId: true,
          primaryUrl: true,
          year: true,
        },
      },
    },
  });

  const scored: EvidenceHit[] = [];
  for (const chunk of chunks) {
    const score = scoreText(chunk.text, chunk.document.title, terms);
    if (score < minScore) continue;
    const arxivId = chunk.document.arxivId;
    scored.push({
      chunkId: chunk.id,
      documentId: chunk.document.id,
      chunkIndex: chunk.chunkIndex,
      sectionPath: chunk.sectionPath,
      text: chunk.text,
      score,
      title: chunk.document.title,
      arxivId,
      primaryUrl: chunk.document.primaryUrl,
      year: chunk.document.year,
      citationKey: arxivId
        ? `arXiv:${arxivId}#${chunk.sectionPath ?? "chunk"}-${chunk.chunkIndex}`
        : `${chunk.document.id}#${chunk.chunkIndex}`,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex);

  // Diversify a bit across documents
  const seenDocs = new Set<string>();
  const diversified: EvidenceHit[] = [];
  for (const hit of scored) {
    const already = seenDocs.has(hit.documentId);
    if (already && diversified.filter((d) => d.documentId === hit.documentId).length >= 2) {
      continue;
    }
    seenDocs.add(hit.documentId);
    diversified.push(hit);
    if (diversified.length >= limit) break;
  }
  return diversified;
}
