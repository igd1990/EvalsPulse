import "dotenv/config";
import { answerWithKb } from "../src/lib/kb/chat";
import type { AdaptiveRetrievalStats } from "../src/lib/research/types";

const CASES = [
  {
    id: "healthcare",
    question: "if I have to evaluate evals for a healthcare software what should I know?",
  },
  { id: "geval", question: "What is G-Eval?" },
  {
    id: "es-10",
    question: "How do I choose an evaluator for a domain that differs from the judge's training papers?",
  },
];

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

async function main() {
  const live = process.argv.includes("--live");
  const rows = [];
  for (const item of CASES) {
    const t0 = Date.now();
    const result = await answerWithKb(item.question, {
      persist: false,
      pipeline: "F",
      liveArxiv: live,
    });
    const stats = (result.adaptiveRetrieval ?? null) as AdaptiveRetrievalStats | null;
    const matrix = result.evidenceMatrix as
      | { rows?: Array<{ applicability: string; status: string }> }
      | undefined;
    const selected = (matrix?.rows ?? []).filter((row) => row.applicability !== "not_applicable");
    const supported = selected.filter((row) => row.status === "supported").length;
    rows.push({
      id: item.id,
      latencyMs: Date.now() - t0,
      retrieveMs: result.retrieveMs ?? 0,
      gaps: result.gaps ?? [],
      supported,
      selected: selected.length,
      stats,
      citations: result.citations.map((citation) => citation.arxivId).filter(Boolean),
    });
  }

  const latencies = rows.map((row) => row.retrieveMs);
  const fallback = rows.filter((row) => row.stats?.fallbackInvoked).length;
  const cacheHits = rows.filter((row) => row.stats?.cacheHit).length;
  const liveSearches = rows.filter((row) => row.stats?.liveSearch).length;
  const resolved = rows.filter(
    (row) =>
      (row.stats?.gapsBeforeExternal.length ?? 0) > 0 &&
      (row.stats?.gapsAfterExternal.length ?? 0) < (row.stats?.gapsBeforeExternal.length ?? 0),
  ).length;
  const avoidable = rows.filter(
    (row) => row.stats?.liveSearch && (row.stats.gapsBeforeExternal.length === 0 || row.stats.cacheHit),
  ).length;

  console.log(
    JSON.stringify(
      {
        live,
        n: rows.length,
        fallbackInvocationRate: fallback / rows.length,
        cacheHitRate: cacheHits / rows.length,
        liveSearchRate: liveSearches / rows.length,
        gapResolutionRate: fallback ? resolved / fallback : 0,
        unnecessaryFallbackRate: liveSearches ? avoidable / liveSearches : 0,
        retrieveP50: percentile(latencies, 50),
        retrieveP95: percentile(latencies, 95),
        rows,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
