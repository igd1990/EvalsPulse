import {
  retrieveEvidence,
  type EvidenceHit,
  type RetrievalMode,
  type RetrieveFilters,
} from "@/lib/kb/retrieve";
import type { SearchQuery } from "@/lib/research/types";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";
import type { ResearchBudgets } from "@/lib/research/types";
import { budgetExhausted } from "@/lib/research/budgets";

export async function hybridSearch(
  queries: SearchQuery[],
  options: {
    retrievalMode?: RetrievalMode;
    filters?: RetrieveFilters;
    limitPerQuery?: number;
    tracer?: QueryTracer;
    budget?: BudgetState;
    budgets?: ResearchBudgets;
  } = {},
): Promise<EvidenceHit[]> {
  const merged = new Map<string, EvidenceHit>();
  for (const query of queries) {
    if (options.budget && options.budgets && budgetExhausted(options.budget, options.budgets)) {
      break;
    }
    if (options.budget) options.budget.queriesUsed += 1;
    const t0 = Date.now();
    const hits = await retrieveEvidence(query.text, {
      limit: options.limitPerQuery ?? 6,
      mode: options.retrievalMode ?? "hybrid",
      filters: options.filters,
    });
    await options.tracer?.call({
      stage: "criterion_retrieval",
      kind: "retrieve",
      provider: "evalspulse-kb",
      model: options.retrievalMode ?? "hybrid",
      prompt: query.text,
      response: JSON.stringify(
        hits.map((hit) => ({
          key: hit.citationKey,
          arxivId: hit.arxivId,
          score: hit.score,
        })),
      ),
      latencyMs: Date.now() - t0,
    });
    const kept: string[] = [];
    for (const hit of hits) {
      const prev = merged.get(hit.chunkId);
      if (!prev || hit.score > prev.score) {
        merged.set(hit.chunkId, hit);
        kept.push(hit.chunkId);
      }
    }
    await options.tracer?.stage({
      stage: "search_execute",
      moduleName: "evidenceRetriever",
      inputSummary: `${query.id}: ${query.text}`,
      decision: `${hits.length} candidates`,
      output: {
        searchId: query.id,
        query: query.text,
        objective: query.objective ?? null,
        targetRubric: query.criterionId ?? null,
        strategy: options.retrievalMode ?? "hybrid",
        filters: options.filters ?? {},
        candidateCount: hits.length,
        topPassages: hits.slice(0, 5).map((hit) => ({
          id: hit.chunkId,
          citationKey: hit.citationKey,
          score: hit.score,
        })),
        selectedPassages: kept,
        rejectedPassages: hits
          .filter((hit) => !kept.includes(hit.chunkId))
          .map((hit) => ({ id: hit.chunkId, reason: "A higher-scoring copy of this passage was already kept." })),
      },
      latencyMs: Date.now() - t0,
    });
  }
  return [...merged.values()].sort((a, b) => b.score - a.score);
}
