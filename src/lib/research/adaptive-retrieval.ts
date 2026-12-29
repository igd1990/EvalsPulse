import type { EvidenceHit } from "@/lib/kb/retrieve";
import { fetchArxivPaper } from "@/lib/kb/arxiv-fetch";
import {
  buildGapSearchQuery,
  searchArxivAbstracts,
  type ArxivCandidate,
} from "@/lib/kb/arxiv-search";
import {
  hitsFromCandidate,
  queuePaperCache,
  searchPaperCache,
} from "@/lib/kb/paper-cache";
import { extractEvidence, mergeAndDeduplicate } from "@/lib/research/evidence-extractor";
import { applySufficiency } from "@/lib/research/evidence-sufficiency";
import { detectRequiredGaps } from "@/lib/research/gap-detector";
import { rankCandidates } from "@/lib/research/paper-ranker";
import { queryDomain } from "@/lib/research/evidence-sufficiency";
import {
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
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

function mergeHits(existing: EvidenceHit[], incoming: EvidenceHit[]): EvidenceHit[] {
  const byId = new Map(existing.map((hit) => [hit.chunkId, hit]));
  for (const hit of incoming) {
    const prev = byId.get(hit.chunkId);
    if (!prev || hit.score > prev.score) byId.set(hit.chunkId, hit);
  }
  return [...byId.values()].sort((a, b) => b.score - a.score);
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
  const matrix = await applySufficiency({
    query: input.query,
    profile: input.profile,
    selected: input.selected,
    matrix: relevance,
    tracer: input.tracer,
    budget: input.budget,
  });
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
  let hits = input.hits;
  let evidence = input.evidence;
  let matrix = input.matrix;
  let gaps = detectRequiredGaps(input.selected, matrix);
  const gapsBeforeExternal = gaps.map((gap) => gap.id);
  const stats: AdaptiveRetrievalStats = {
    fallbackInvoked: gaps.length > 0,
    cacheSearched: false,
    cacheHit: false,
    liveSearch: false,
    papersFetched: [],
    gapsBeforeExternal,
    gapsAfterExternal: gapsBeforeExternal,
    externalMs: 0,
  };

  if (gaps.length === 0) {
    stats.externalMs = Date.now() - t0;
    return { hits, evidence, matrix, stats };
  }

  const domain = queryDomain(input.query, input.profile);
  const cacheQuery = [input.query, domain, ...gaps.map((gap) => gap.question)].join(" ");
  const cacheStarted = Date.now();
  const cached = await searchPaperCache(cacheQuery, 8);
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
  let priorGain = measureEvidence(matrix, hits);
  if (cached.length > 0) {
    hits = mergeHits(hits, cached);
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
    const cacheGain = measureEvidence(matrix, hits);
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

  if (gaps.length > 0 && input.liveArxiv && Date.now() < deadlineAt) {
    const searchQuery = buildGapSearchQuery(
      input.query,
      gaps.map((gap) => gap.question),
    );
    const searchStarted = Date.now();
    let candidates: ArxivCandidate[] = [];
    try {
      candidates = await searchArxivAbstracts(searchQuery, { maxResults: 20, deadlineAt });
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
    const known = new Set(hits.map((hit) => hit.arxivId).filter(Boolean));
    candidates = candidates.filter((candidate) => !known.has(candidate.arxivId));
    if (stats.liveSearch) {
      await input.tracer?.stage({
        stage: "live_search",
        moduleName: "arxivSearch",
        inputSummary: searchQuery,
        decision: `${candidates.length} new candidates`,
        output: candidates.map((candidate) => candidate.arxivId),
        latencyMs: Date.now() - searchStarted,
      });
    }

    const rankStarted = Date.now();
    const ranked = rankCandidates(candidates, input.query, gaps, hits, domain);
    await input.tracer?.stage({
      stage: "candidate_ranking",
      moduleName: "paperRanker",
      inputSummary: `${ranked.length} candidates`,
      decision: ranked
        .slice(0, 3)
        .map((candidate) => `${candidate.arxivId}:${candidate.score.toFixed(2)}`)
        .join(", ") || "no candidates",
      output: ranked.slice(0, 5),
      latencyMs: Date.now() - rankStarted,
    });

    for (const candidate of ranked.slice(0, 3)) {
      if (deadlineAt - Date.now() < 4000 || gaps.length === 0) break;
      const fetchStarted = Date.now();
      let payload;
      try {
        payload = await fetchArxivPaper(candidate.arxivId, {
          preferFullText: deadlineAt - Date.now() > 8000,
        });
      } catch (err) {
        await input.tracer?.stage({
          stage: "selective_fetch",
          moduleName: "arxivFetch",
          inputSummary: candidate.arxivId,
          decision: err instanceof Error ? err.message : String(err),
          output: { arxivId: candidate.arxivId },
          latencyMs: Date.now() - fetchStarted,
          status: "error",
        });
        payload = undefined;
      }
      const passages = hitsFromCandidate(candidate, payload);
      hits = mergeHits(hits, passages);
      stats.papersFetched.push(candidate.arxivId);
      queuePaperCache({ candidate, payload });
      await input.tracer?.stage({
        stage: "selective_fetch",
        moduleName: "arxivFetch",
        inputSummary: candidate.arxivId,
        decision: `${passages.length} passages; permission=${candidate.sourcePermission}`,
        output: { arxivId: candidate.arxivId, passages: passages.length },
        latencyMs: Date.now() - fetchStarted,
      });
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
      const fetchGain = measureEvidence(matrix, hits);
      const improved = evidenceImproved(priorGain, fetchGain);
      await input.tracer?.stage({
        stage: "evidence_gain",
        moduleName: "evidenceGain",
        inputSummary: candidate.arxivId,
        decision: formatEvidenceGain(priorGain, fetchGain),
        output: { before: priorGain, after: fetchGain, improved },
        latencyMs: 0,
      });
      priorGain = fetchGain;
      if (!improved) break;
    }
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
