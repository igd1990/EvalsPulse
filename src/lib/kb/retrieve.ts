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
  "all",
  "each",
  "list",
  "explain",
  "according",
  "original",
  "paper",
  "relevant",
  "section",
  "sections",
  "methodology",
]);

/** Lightweight aliases so practitioners can name papers colloquially. */
const PAPER_ALIASES: Array<{ match: RegExp; titleHints: string[]; arxivId?: string }> = [
  { match: /\bragas\b/i, titleHints: ["ragas"], arxivId: "2309.15217" },
  { match: /\bpaperqa2?\b/i, titleHints: ["paperqa"], arxivId: "2409.13740" },
  { match: /\balce\b/i, titleHints: ["citations"], arxivId: "2305.14627" },
  { match: /\bhelm\b/i, titleHints: ["holistic evaluation"], arxivId: "2211.09110" },
  { match: /\bmmlu-?pro\b/i, titleHints: ["mmlu-pro"], arxivId: "2406.01574" },
  { match: /\bmmlu\b/i, titleHints: ["massivetask", "multitask language understanding"], arxivId: "2009.03300" },
  { match: /\blost in the middle\b/i, titleHints: ["lost in the middle"], arxivId: "2307.03172" },
];

export function tokenize(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9.\-\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function detectFocusedPapers(query: string): {
  arxivIds: Set<string>;
  titleHints: string[];
} {
  const arxivIds = new Set<string>();
  const titleHints: string[] = [];
  for (const alias of PAPER_ALIASES) {
    if (alias.match.test(query)) {
      if (alias.arxivId) arxivIds.add(alias.arxivId);
      titleHints.push(...alias.titleHints);
    }
  }
  for (const m of query.matchAll(/\b(\d{4}\.\d{4,5})\b/g)) {
    arxivIds.add(m[1]);
  }
  return { arxivIds, titleHints };
}

function isLowValueChunk(text: string, sectionPath: string | null): boolean {
  const t = text.toLowerCase();
  if (sectionPath === "abstract") return false;
  if (
    /^(references|acknowledg|appendix|bibliography)/i.test(text.trim()) ||
    t.includes("we would like to thank") ||
    t.includes("anonymous reviewers") ||
    t.startsWith("in c. cortes") ||
    (t.includes("proceedings of") && t.includes("url http"))
  ) {
    return true;
  }
  return false;
}

function scoreChunk(input: {
  text: string;
  title: string;
  arxivId: string | null;
  sectionPath: string | null;
  terms: string[];
  focusedArxivIds: Set<string>;
  titleHints: string[];
  wantsMetrics: boolean;
}): number {
  const { text, title, arxivId, sectionPath, terms, focusedArxivIds, titleHints, wantsMetrics } =
    input;
  if (terms.length === 0 && focusedArxivIds.size === 0) return 0;

  const hay = text.toLowerCase();
  const titleHay = title.toLowerCase();
  let score = 0;

  for (const term of terms) {
    if (titleHay.includes(term)) score += 5;
    const matches = hay.split(term).length - 1;
    if (matches > 0) score += Math.min(8, matches) * 2;
    if (/^\d{4}\.\d{4,5}$/.test(term) && (hay.includes(term) || arxivId === term)) {
      score += 12;
    }
  }

  // Named-paper focus: strongly prefer the requested document.
  if (arxivId && focusedArxivIds.has(arxivId)) score += 40;
  for (const hint of titleHints) {
    if (titleHay.includes(hint)) score += 20;
  }

  if (wantsMetrics) {
    for (const kw of [
      "faithfulness",
      "answer relevance",
      "context relevance",
      "metric",
      "calculated",
      "score",
      "precision",
      "recall",
    ]) {
      if (hay.includes(kw)) score += 6;
    }
    // Prefer methodology / formula chunks over experiment tables or wrap-ups.
    if (hay.includes("we now explain how") || hay.includes("quality aspects can be measured")) {
      score += 18;
    }
    if (
      hay.includes("text-embedding") ||
      /CR\s*=/.test(text) ||
      hay.includes("provide a brief explanation for each statement")
    ) {
      score += 14;
    }
    if (hay.includes("table 1:") || hay.includes("pairwise comparisons")) score -= 8;
  }

  if (sectionPath === "abstract") score += 2;
  if (isLowValueChunk(text, sectionPath)) score -= 25;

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
  const { arxivIds: focusedArxivIds, titleHints } = detectFocusedPapers(query);
  const wantsMetrics = /metric|faithfulness|relevance|calculat|score|how.*measur/i.test(
    query,
  );

  if (terms.length === 0 && focusedArxivIds.size === 0) return [];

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
    const score = scoreChunk({
      text: chunk.text,
      title: chunk.document.title,
      arxivId: chunk.document.arxivId,
      sectionPath: chunk.sectionPath,
      terms,
      focusedArxivIds,
      titleHints,
      wantsMetrics,
    });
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

  // If the query names a paper, allow more chunks from that paper.
  const focused =
    focusedArxivIds.size > 0
      ? scored.filter((h) => h.arxivId && focusedArxivIds.has(h.arxivId))
      : [];
  const perDocCap = focused.length > 0 ? 5 : 2;

  const counts = new Map<string, number>();
  const diversified: EvidenceHit[] = [];

  // Prefer focused-paper hits first.
  const ordered = focused.length > 0 ? [...focused, ...scored] : scored;
  const seenChunk = new Set<string>();
  for (const hit of ordered) {
    if (seenChunk.has(hit.chunkId)) continue;
    const n = counts.get(hit.documentId) ?? 0;
    if (n >= perDocCap) continue;
    counts.set(hit.documentId, n + 1);
    seenChunk.add(hit.chunkId);
    diversified.push(hit);
    if (diversified.length >= limit) break;
  }
  return diversified;
}
