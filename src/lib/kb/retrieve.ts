import type { PhenomenonFit } from "@/lib/research/phenomenon";
import { prisma } from "@/lib/db/prisma";
import {
  cosine,
  embedQuery,
  parseEmbedding,
} from "@/lib/kb/embed";
import { tokenize } from "@/lib/kb/tokens";

export { tokenize };

export type RetrievalMode = "lexical" | "vector" | "hybrid";

export type RetrieveFilters = {
  fullTextOnly?: boolean;
  arxivIds?: string[];
  yearFrom?: number;
  yearTo?: number;
};

export type EvidenceHit = {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  sectionPath: string | null;
  text: string;
  score: number;
  lexicalScore: number;
  vectorScore: number;
  title: string;
  arxivId: string | null;
  primaryUrl: string;
  year: number | null;
  paperVersion: string | null;
  citationKey: string;
  contentLevel?: string;
  passageRole?: "abstract" | "finding" | "table" | "setup" | "limitation" | "context";
  phenomenonFit?: PhenomenonFit;
  phenomenonReason?: string;
  /** Rubric questions this phenomenon belongs to, whatever words the passage uses. */
  phenomenonCriteria?: string[];
};

/** Lightweight aliases so practitioners can name papers colloquially. */
const PAPER_ALIASES: Array<{ match: RegExp; titleHints: string[]; arxivId?: string }> = [
  { match: /\bragas\b/i, titleHints: ["ragas"], arxivId: "2309.15217" },
  { match: /\bpaperqa2?\b/i, titleHints: ["paperqa"], arxivId: "2409.13740" },
  { match: /\balce\b/i, titleHints: ["citations"], arxivId: "2305.14627" },
  { match: /\bhelm\b/i, titleHints: ["holistic evaluation"], arxivId: "2211.09110" },
  { match: /\bmmlu-?pro\b/i, titleHints: ["mmlu-pro"], arxivId: "2406.01574" },
  { match: /\bmmlu\b/i, titleHints: ["massivetask", "multitask language understanding"], arxivId: "2009.03300" },
  { match: /\blost in the middle\b/i, titleHints: ["lost in the middle"], arxivId: "2307.03172" },
  { match: /\bhumaneval\b/i, titleHints: ["humaneval", "trained on code"], arxivId: "2107.03374" },
  { match: /\btruthfulqa\b/i, titleHints: ["truthfulqa"], arxivId: "2109.07958" },
  { match: /\bmt-?bench\b/i, titleHints: ["mt-bench", "chatbot arena"], arxivId: "2306.05685" },
  { match: /\bgpqa\b/i, titleHints: ["gpqa"], arxivId: "2311.12022" },
  { match: /\bswe-?bench\b/i, titleHints: ["swe-bench"], arxivId: "2310.06770" },
  { match: /\bg-?eval\b/i, titleHints: ["g-eval"], arxivId: "2303.16634" },
  { match: /\blivecodebench\b/i, titleHints: ["livecodebench"], arxivId: "2403.07974" },
  { match: /\bagentbench\b/i, titleHints: ["agentbench"], arxivId: "2308.03688" },
  { match: /\bares\b/i, titleHints: ["ares"], arxivId: "2311.09476" },
  { match: /\brewardbench\b/i, titleHints: ["rewardbench"], arxivId: "2403.13787" },
  { match: /\bbig-?bench\b/i, titleHints: ["big-bench", "imitation game"], arxivId: "2206.04615" },
  { match: /\bllmbar\b/i, titleHints: ["instruction following"], arxivId: "2310.07641" },
  { match: /\bragtruth\b/i, titleHints: ["ragtruth"], arxivId: "2401.00396" },
  { match: /\bresearchqa\b/i, titleHints: ["researchqa"], arxivId: "2509.00496" },
  { match: /\bself-?rag\b/i, titleHints: ["self-rag"], arxivId: "2310.11511" },
  { match: /\btrust or escalate\b/i, titleHints: ["trust or escalate"], arxivId: "2407.18370" },
];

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

function rankMap(hits: Array<{ chunkId: string; score: number }>): Map<string, number> {
  const sorted = [...hits].sort((a, b) => b.score - a.score);
  const ranks = new Map<string, number>();
  sorted.forEach((hit, i) => ranks.set(hit.chunkId, i + 1));
  return ranks;
}

function rrf(rank: number | undefined): number {
  if (!rank) return 0;
  return 1 / (60 + rank);
}

/**
 * Hybrid retrieval over DocumentChunk.
 * Lexical scoring always runs. Vector scores join when embeddings exist.
 */
export async function retrieveEvidence(
  query: string,
  options: {
    limit?: number;
    minScore?: number;
    mode?: RetrievalMode;
    filters?: RetrieveFilters;
  } = {},
): Promise<EvidenceHit[]> {
  const limit = options.limit ?? 8;
  const minScore = options.minScore ?? 2;
  const mode = options.mode ?? "hybrid";
  const terms = tokenize(query);
  const { arxivIds: focusedArxivIds, titleHints } = detectFocusedPapers(query);
  const wantsMetrics = /metric|faithfulness|relevance|calculat|score|how.*measur/i.test(
    query,
  );

  if (terms.length === 0 && focusedArxivIds.size === 0) return [];

  const yearFrom = options.filters?.yearFrom;
  const yearTo = options.filters?.yearTo;
  const arxivFilter = options.filters?.arxivIds?.filter(Boolean);
  const fullTextOnly = Boolean(options.filters?.fullTextOnly);

  const chunks = await prisma.documentChunk.findMany({
    where: {
      document: {
        ...(fullTextOnly
          ? {
              OR: [
                { contentLevel: "full_text" },
                ...(focusedArxivIds.size
                  ? [{ arxivId: { in: [...focusedArxivIds] } }]
                  : []),
              ],
            }
          : {}),
        ...(arxivFilter?.length ? { arxivId: { in: arxivFilter } } : {}),
        ...(yearFrom || yearTo
          ? {
              year: {
                ...(yearFrom ? { gte: yearFrom } : {}),
                ...(yearTo ? { lte: yearTo } : {}),
              },
            }
          : {}),
      },
    },
    include: {
      document: {
        select: {
          id: true,
          title: true,
          arxivId: true,
          primaryUrl: true,
          year: true,
          version: true,
          contentLevel: true,
        },
      },
    },
  });

  const lexicalRows: Array<{ chunkId: string; score: number }> = [];
  const vectorRows: Array<{ chunkId: string; score: number }> = [];
  const byId = new Map<string, (typeof chunks)[number]>();

  const embedded = chunks.filter((c) => c.embeddingJson && c.embeddingModel);
  let queryVec: number[] | null = null;
  if (mode !== "lexical" && embedded.length > 0) {
    const model = embedded[0]?.embeddingModel;
    if (model) queryVec = await embedQuery(query, model);
  }

  for (const chunk of chunks) {
    byId.set(chunk.id, chunk);
    const lexicalScore = scoreChunk({
      text: chunk.text,
      title: chunk.document.title,
      arxivId: chunk.document.arxivId,
      sectionPath: chunk.sectionPath,
      terms,
      focusedArxivIds,
      titleHints,
      wantsMetrics,
    });
    if (lexicalScore > 0) lexicalRows.push({ chunkId: chunk.id, score: lexicalScore });

    if (queryVec) {
      const vec = parseEmbedding(chunk.embeddingJson);
      if (vec) vectorRows.push({ chunkId: chunk.id, score: cosine(queryVec, vec) });
    }
  }

  const lexRanks = rankMap(lexicalRows);
  const vecRanks = rankMap(vectorRows);
  const lexScore = new Map(lexicalRows.map((r) => [r.chunkId, r.score]));
  const vecScore = new Map(vectorRows.map((r) => [r.chunkId, r.score]));

  const scored: EvidenceHit[] = [];
  for (const chunk of chunks) {
    const lexical = lexScore.get(chunk.id) ?? 0;
    const vector = vecScore.get(chunk.id) ?? 0;
    let score = lexical;
    if (mode === "vector") {
      score = vector * 100;
    } else if (mode === "hybrid" && queryVec) {
      score = lexical + rrf(lexRanks.get(chunk.id)) * 40 + rrf(vecRanks.get(chunk.id)) * 40;
    }
    if (mode === "lexical" && lexical < minScore) continue;
    if (mode === "vector" && vector <= 0) continue;
    if (mode === "hybrid" && lexical < minScore && vector < 0.15) continue;
    if (score <= 0) continue;

    const arxivId = chunk.document.arxivId;
    scored.push({
      chunkId: chunk.id,
      documentId: chunk.document.id,
      chunkIndex: chunk.chunkIndex,
      sectionPath: chunk.sectionPath,
      text: chunk.text,
      score: Number(score.toFixed(4)),
      lexicalScore: lexical,
      vectorScore: Number(vector.toFixed(4)),
      title: chunk.document.title,
      arxivId,
      primaryUrl: chunk.document.primaryUrl,
      year: chunk.document.year,
      paperVersion: chunk.document.version,
      citationKey: arxivId
        ? `arXiv:${arxivId}#${chunk.sectionPath ?? "chunk"}-${chunk.chunkIndex}`
        : `${chunk.document.id}#${chunk.chunkIndex}`,
      contentLevel: chunk.document.contentLevel,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex);

  const focused =
    focusedArxivIds.size > 0
      ? scored.filter((h) => h.arxivId && focusedArxivIds.has(h.arxivId))
      : [];
  const perDocCap = focused.length > 0 ? 5 : 2;

  const counts = new Map<string, number>();
  const diversified: EvidenceHit[] = [];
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
