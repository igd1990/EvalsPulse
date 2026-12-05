/** Keyword / category relevance for AI evals. Tune later; no ML in v1. */

const KEYWORDS = [
  "evaluat",
  "benchmark",
  "leaderboard",
  "mmlu",
  "helm",
  "arena",
  "lmsys",
  "lm-eval",
  "lm_eval",
  "eleuther",
  "harness",
  "capability",
  "alignment",
  "red team",
  "red-team",
  "safety eval",
  "model eval",
  "ai eval",
  "llm eval",
  "test suite",
  "scoring",
  "metric",
  "truthfulqa",
  "humaneval",
  "bigbench",
  "big-bench",
  "gpqa",
  "swe-bench",
  "swebench",
  "agentbench",
  "mt-bench",
  "mtbench",
  "livecodebench",
  "open llm",
  "openllm",
];

export function isEvalsRelevant(input: {
  title: string;
  summary?: string | null;
  categories?: string[];
  tags?: string[];
}): boolean {
  const haystack = [
    input.title,
    input.summary ?? "",
    ...(input.categories ?? []),
    ...(input.tags ?? []),
  ]
    .join(" ")
    .toLowerCase();

  return KEYWORDS.some((kw) => haystack.includes(kw));
}

export { KEYWORDS as EVALS_KEYWORDS };
