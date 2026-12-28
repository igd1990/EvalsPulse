import type { ResearchBudgets } from "@/lib/research/types";

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getResearchBudgets(): ResearchBudgets {
  return {
    maxRetrievalRounds: envInt("EVALSPULSE_MAX_RETRIEVAL_ROUNDS", 2),
    maxSearchQueries: envInt("EVALSPULSE_MAX_SEARCH_QUERIES", 12),
    maxRevisions: envInt("EVALSPULSE_MAX_REVISIONS", 1),
    latencyBudgetMs: envInt("EVALSPULSE_LATENCY_BUDGET_MS", 90_000),
    tokenBudget: envInt("EVALSPULSE_TOKEN_BUDGET", 24_000),
    externalRetrievalBudgetMs: envInt("EVALSPULSE_EXTERNAL_RETRIEVAL_BUDGET_MS", 15_000),
  };
}

export function liveArxivEnabled(): boolean {
  const flag = process.env.EVALSPULSE_LIVE_ARXIV?.trim().toLowerCase();
  if (flag === "false" || flag === "0") return false;
  return true;
}

export type BudgetState = {
  startedAt: number;
  queriesUsed: number;
  tokensUsed: number;
  revisionsUsed: number;
};

export function createBudgetState(): BudgetState {
  return { startedAt: Date.now(), queriesUsed: 0, tokensUsed: 0, revisionsUsed: 0 };
}

export function budgetExhausted(state: BudgetState, budgets: ResearchBudgets): boolean {
  if (Date.now() - state.startedAt >= budgets.latencyBudgetMs) return true;
  if (state.queriesUsed >= budgets.maxSearchQueries) return true;
  if (state.tokensUsed >= budgets.tokenBudget) return true;
  return false;
}
