import type { EvidenceHit } from "@/lib/kb/retrieve";
import { fetchArxivPaper } from "@/lib/kb/arxiv-fetch";
import {
  buildGapSearchQuery,
  searchArxivAbstracts,
  type ArxivCandidate,
} from "@/lib/kb/arxiv-search";
import {
  loadCachedCandidate,
  queuePaperCache,
  searchPaperCache,
  selectCandidatePassages,
} from "@/lib/kb/paper-cache";
import { classifyPassages } from "@/lib/research/answer-passages";
import { tracePaperSelection } from "@/lib/research/paper-trace";
import { isFinding, phenomenonFocus, type PhenomenonFocus } from "@/lib/research/phenomenon";
import { extractEvidence, mergeAndDeduplicate } from "@/lib/research/evidence-extractor";
import { applySufficiency } from "@/lib/research/evidence-sufficiency";
import { detectRequiredGaps } from "@/lib/research/gap-detector";
import { decompositionSearchTerms } from "@/lib/research/query-decomposition";
import { rankCandidates } from "@/lib/research/paper-ranker";
import { queryDomain } from "@/lib/research/evidence-sufficiency";
import {
  diffEvidenceIds,
  evidenceImproved,
  formatEvidenceGain,
  measureEvidence,
} from "@/lib/research/evidence-gain";
import type {
  AdaptiveRetrievalStats,
  EvidenceMatrix,
  EvidenceRecord,
  QueryProfile,
  SelectedCriterion,
} from "@/lib/research/types";
import { inPhase, type QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

export function mergeHits(existing: EvidenceHit[], incoming: EvidenceHit[]): EvidenceHit[] {
  const byId = new Map(existing.map((hit) => [hit.chunkId, hit]));
  for (const hit of incoming) {
    const prev = byId.get(hit.chunkId);
    if (!prev || hit.score > prev.score) byId.set(hit.chunkId, hit);
  }
  return [...byId.values()].sort((a, b) => b.score - a.score);
}

const MAX_FULL_TEXT_REFETCHES = 2;
const FULL_TEXT_MIN_MS = 8000;

function hasFullText(hit: EvidenceHit): boolean {
  return hit.contentLevel !== undefined && hit.contentLevel !== "abstract_only";
}

/** Papers known only by an abstract that bears on the question, best match first. */
export function papersNeedingFullText(hits: EvidenceHit[], focus: PhenomenonFocus | null): string[] {
  if (!focus) return [];
  const complete = new Set(hits.filter(hasFullText).map((hit) => hit.arxivId));
  const findingInHand = hits.some((hit) => hasFullText(hit) && isFinding(hit.phenomenonFit));
  const wanted = hits.filter(
    (hit) =>
      hit.arxivId &&
      hit.contentLevel === "abstract_only" &&
      !complete.has(hit.arxivId) &&
      (isFinding(hit.phenomenonFit) || (hit.phenomenonFit === "adjacent" && !findingInHand)),
  );
  wanted.sort((a, b) => Number(isFinding(b.phenomenonFit)) - Number(isFinding(a.phenomenonFit)) || b.score - a.score);
  return [...new Set(wanted.map((hit) => hit.arxivId!))].slice(0, MAX_FULL_TEXT_REFETCHES);
}

async function reassess(input: {
  query: string;
  profile: QueryProfile;
  selected: SelectedCriterion[];
  hits: EvidenceHit[];
  evidence: EvidenceRecord[];
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<{ evidence: EvidenceRecord[]; matrix: EvidenceMatrix; gaps: SelectedCriterion[] }> {
  const extracted = extractEvidence(input.hits, input.selected, input.tracer);
  const evidence = mergeAndDeduplicate(input.evidence, extracted);
  const { assessEvidence } = await import("@/lib/research/evidence-matrix");
  const relevance = assessEvidence(input.selected, evidence, input.tracer, input.profile.domain);
  const matrix = await inPhase(input.tracer, "evidence_check", () => applySufficiency({
    query: input.query,
    profile: input.profile,
    selected: input.selected,
    matrix: relevance,
    hits: input.hits,
    tracer: input.tracer,
    budget: input.budget,
  }));
  const gaps = detectRequiredGaps(input.selected, matrix, input.tracer);
  return { evidence, matrix, gaps };
}

export async function runAdaptiveRetrieval(input: {
  query: string;
  profile: QueryProfile;
  selected: SelectedCriterion[];
  hits: EvidenceHit[];
  evidence: EvidenceRecord[];
  matrix: EvidenceMatrix;
  liveArxiv: boolean;
  /** Adds supporting passages once a finding is in hand, before the next evidence check. */
  addSupporting?: (hits: EvidenceHit[]) => Promise<EvidenceHit[]>;
  deadlineMs: number;
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<{
  hits: EvidenceHit[];
  evidence: EvidenceRecord[];
  matrix: EvidenceMatrix;
  stats: AdaptiveRetrievalStats;
}> {
  const t0 = Date.now();
  const deadlineAt = t0 + input.deadlineMs;
  const focus = phenomenonFocus(input.query, input.profile);
  const addSupporting = input.addSupporting ?? (async (found: EvidenceHit[]) => found);
  let hits = input.hits;
  let evidence = input.evidence;
  let matrix = input.matrix;
  let gaps = detectRequiredGaps(input.selected, matrix);
  const gapsBeforeExternal = gaps.map((gap) => gap.id);
  const stats: AdaptiveRetrievalStats = {
    fallbackInvoked: gaps.length > 0 || (input.liveArxiv && papersNeedingFullText(hits, focus).length > 0),
    cacheSearched: false,
    cacheHit: false,
    liveSearch: false,
    papersFetched: [],
    gapsBeforeExternal,
    gapsAfterExternal: gapsBeforeExternal,
    externalMs: 0,
  };

  if (!stats.fallbackInvoked) {
    stats.externalMs = Date.now() - t0;
    return { hits, evidence, matrix, stats };
  }

  const domain = queryDomain(input.query, input.profile);
  let priorGain = measureEvidence(matrix, hits, input.query);
  if (gaps.length > 0) {
    const cacheQuery = [input.query, domain, ...gaps.map((gap) => gap.question)].join(" ");
    const cacheStarted = Date.now();
    const cached = await searchPaperCache(cacheQuery, 8, focus);
    stats.cacheSearched = true;
    stats.cacheHit = cached.length > 0;
    await input.tracer?.stage({
      stage: "cache_lookup",
      moduleName: "paperCache",
      inputSummary: cacheQuery,
      decision: cached.length ? `${cached.length} cached passages` : "cache miss",
      output: cached.map((hit) => hit.citationKey),
      latencyMs: Date.now() - cacheStarted,
    });
    const held = new Set(hits.map((hit) => hit.chunkId));
    if (cached.some((hit) => !held.has(hit.chunkId))) {
      hits = await addSupporting(await classifyPassages(mergeHits(hits, cached), focus, input.tracer));
      const next = await reassess({
        query: input.query,
        profile: input.profile,
        selected: input.selected,
        hits,
        evidence,
        tracer: input.tracer,
        budget: input.budget,
      });
      evidence = next.evidence;
      matrix = next.matrix;
      gaps = next.gaps;
      const cacheGain = measureEvidence(matrix, hits, input.query);
      await input.tracer?.stage({
        stage: "evidence_gain",
        moduleName: "evidenceGain",
        inputSummary: "paper cache",
        decision: formatEvidenceGain(priorGain, cacheGain),
        output: { before: priorGain, after: cacheGain, improved: evidenceImproved(priorGain, cacheGain) },
        latencyMs: 0,
      });
      priorGain = cacheGain;
    }
  }

  const readPaper = async (candidate: ArxivCandidate, stored: boolean): Promise<boolean> => {
    const fetchStarted = Date.now();
    const beforeIds = hits.map((hit) => hit.chunkId);
    const beforeStatus = matrix.rows.map((row) => `${row.criterionId}:${row.status}`);
    let payload;
    try {
      payload = await inPhase(input.tracer, "paper_fetch", () =>
        fetchArxivPaper(candidate.arxivId, { preferFullText: deadlineAt - Date.now() > FULL_TEXT_MIN_MS }),
      );
    } catch (err) {
      await input.tracer?.stage({
        stage: "selective_fetch",
        moduleName: "arxivFetch",
        inputSummary: candidate.arxivId,
        decision: err instanceof Error ? err.message : String(err),
        output: { arxivId: candidate.arxivId, fetchResult: "unavailable", stopReason: "fetch failure" },
        latencyMs: Date.now() - fetchStarted,
        status: "error",
      });
      payload = undefined;
    }
    const selection = selectCandidatePassages(candidate, payload, { query: input.query, profile: input.profile });
    const passages = selection.hits;
    if (passages.some(hasFullText)) {
      const replaced = new Set(
        hits.filter((hit) => hit.arxivId === candidate.arxivId && !hasFullText(hit)).map((hit) => hit.chunkId),
      );
      hits = hits.filter((hit) => !replaced.has(hit.chunkId));
      evidence = evidence.filter((row) => !replaced.has(row.chunkId));
    }
    if (!stored || passages.some(hasFullText)) hits = mergeHits(hits, passages);
    stats.papersFetched.push(candidate.arxivId);
    if (!stored || candidate.sourcePermission === "open") queuePaperCache({ candidate, payload });
    await input.tracer?.stage({
      stage: "selective_fetch",
      moduleName: "arxivFetch",
      inputSummary: candidate.arxivId,
      decision: `${passages.length} passages; permission=${candidate.sourcePermission}`,
      output: {
        arxivId: candidate.arxivId,
        version: candidate.version,
        fetchResult: selection.fetchResult,
        availableSections: selection.availableSections,
        extractedSections: selection.extractedSections,
        selectedSections: selection.selectedSections,
        truncated: selection.truncated,
        passages: passages.map((hit) => hit.chunkId),
        ...(payload?.extractionTrace ? { extraction: payload.extractionTrace } : {}),
      },
      latencyMs: Date.now() - fetchStarted,
    });
    await tracePaperSelection(input.tracer, candidate.arxivId, selection);
    if (stored && !passages.some(hasFullText)) return false;
    hits = await addSupporting(await classifyPassages(hits, focus, input.tracer));
    const next = await reassess({
      query: input.query,
      profile: input.profile,
      selected: input.selected,
      hits,
      evidence,
      tracer: input.tracer,
      budget: input.budget,
    });
    evidence = next.evidence;
    matrix = next.matrix;
    gaps = next.gaps;
    const fetchGain = measureEvidence(matrix, hits, input.query);
    const improved = evidenceImproved(priorGain, fetchGain);
    await input.tracer?.stage({
      stage: "evidence_diff",
      moduleName: "evidenceGain",
      inputSummary: candidate.arxivId,
      decision: formatEvidenceGain(priorGain, fetchGain),
      output: {
        ...diffEvidenceIds(beforeIds, hits.map((hit) => hit.chunkId)),
        sufficiencyIds: matrix.rows.flatMap((row) => row.evidence.map((item) => item.chunkId)),
        previousStatus: beforeStatus,
        nextStatus: matrix.rows.map((row) => `${row.criterionId}:${row.status}`),
        before: priorGain,
        after: fetchGain,
        improved,
      },
      latencyMs: 0,
    });
    priorGain = fetchGain;
    return improved;
  };

  const reread = input.liveArxiv ? papersNeedingFullText(hits, focus) : [];
  for (const arxivId of reread) {
    if (deadlineAt - Date.now() <= FULL_TEXT_MIN_MS) break;
    const candidate = await loadCachedCandidate(arxivId);
    if (candidate) await readPaper(candidate, true);
  }

  if (gaps.length > 0 && input.liveArxiv && Date.now() < deadlineAt) {
    const searchQuery = buildGapSearchQuery(
      input.query,
      gaps.map((gap) => gap.question),
      decompositionSearchTerms(input.profile),
    );
    const searchStarted = Date.now();
    let candidates: ArxivCandidate[] = [];
    try {
      candidates = await inPhase(input.tracer, "arxiv_search", () =>
        searchArxivAbstracts(searchQuery, { maxResults: 20, deadlineAt }),
      );
      stats.liveSearch = true;
    } catch (err) {
      await input.tracer?.stage({
        stage: "live_search",
        moduleName: "arxivSearch",
        inputSummary: searchQuery,
        decision: err instanceof Error ? err.message : String(err),
        output: { error: true },
        latencyMs: Date.now() - searchStarted,
        status: "error",
      });
    }
    // A paper held only as an abstract stays a candidate, because its full text may still help.
    const known = new Set([...hits.filter(hasFullText).map((hit) => hit.arxivId), ...stats.papersFetched]);
    candidates = candidates.filter((candidate) => !known.has(candidate.arxivId));
    if (stats.liveSearch) {
      await input.tracer?.stage({
        stage: "live_search",
        moduleName: "arxivSearch",
        inputSummary: searchQuery,
        decision: `${candidates.length} new candidates`,
        output: { searchExpression: searchQuery, candidates: candidates.map((candidate) => candidate.arxivId) },
        latencyMs: Date.now() - searchStarted,
      });
    }

    const rankStarted = Date.now();
    const ranked = rankCandidates(candidates, input.query, gaps, hits, domain, input.profile);
    await input.tracer?.stage({
      stage: "candidate_ranking",
      moduleName: "paperRanker",
      inputSummary: `${ranked.length} candidates`,
      decision: ranked
        .slice(0, 3)
        .map((candidate) => `${candidate.arxivId}:${candidate.score.toFixed(2)}`)
        .join(", ") || "no candidates",
      output: ranked.slice(0, 8).map((candidate) => ({
        arxivId: candidate.arxivId,
        version: candidate.version,
        score: candidate.score,
        relevance: candidate.relevance,
        gapCoverage: candidate.gapCoverage,
        domainFit: candidate.domainFit,
        novelty: candidate.novelty,
      })),
      latencyMs: Date.now() - rankStarted,
    });

    let stopReason = "candidates exhausted";
    for (const candidate of ranked.slice(0, 3)) {
      if (deadlineAt - Date.now() < 4000) {
        stopReason = "budget exhausted";
        break;
      }
      if (gaps.length === 0) {
        stopReason = "sufficient evidence";
        break;
      }
      const improved = await readPaper(candidate, false);
      if (!improved) {
        stopReason = "no gain";
        break;
      }
    }
    await input.tracer?.stage({
      stage: "retrieval_stop",
      moduleName: "adaptiveRetrieval",
      inputSummary: searchQuery,
      decision: stopReason,
      output: { stopReason, fetched: stats.papersFetched },
      latencyMs: 0,
    });
  }

  stats.gapsAfterExternal = gaps.map((gap) => gap.id);
  stats.externalMs = Date.now() - t0;
  await input.tracer?.stage({
    stage: "adaptive_retrieval",
    moduleName: "adaptiveRetrieval",
    inputSummary: gapsBeforeExternal.join(", ") || "no gaps",
    decision: stats.gapsAfterExternal.length
      ? `unresolved ${stats.gapsAfterExternal.join(", ")}`
      : "required gaps closed",
    output: stats,
    latencyMs: stats.externalMs,
  });
  return { hits, evidence, matrix, stats };
}
