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
    for (const hit of hits) {
      const prev = merged.get(hit.chunkId);
      if (!prev || hit.score > prev.score) merged.set(hit.chunkId, hit);
    }
  }
  return [...merged.values()].sort((a, b) => b.score - a.score);
}
