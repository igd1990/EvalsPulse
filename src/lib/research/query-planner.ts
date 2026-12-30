import type { QueryProfile, SearchQuery, SelectedCriterion } from "@/lib/research/types";
import { decompositionSearchTerms } from "@/lib/research/query-decomposition";
import type { QueryTracer } from "@/lib/research/tracer";

const SUBQUERY_HINTS: Record<string, string> = {
  EQ02: "metrics suitable for",
  EQ03: "precision and recall",
  EQ04: "agreement with human judgments",
  EQ05: "order sensitivity position bias",
  EQ06: "superficial characteristics bias",
  EQ07: "failure modes of LLM judges",
  EQ09: "human-annotated evaluation datasets ground truth",
  EQ11: "adversarial robustness of LLM evaluators",
  EQ12: "judge performance across domains and models",
  EQ13: "evaluation data selection",
  EQ14: "abstention handling invalid outputs",
  EQ15: "verdict aggregation",
  EQ16: "confidence calibration of evaluators",
  EQ18: "rubric coverage",
  EQ19: "statistical uncertainty error bars",
  EQ20: "comparability of evaluation protocols",
};

export function generateSearchQueries(
  query: string,
  profile: QueryProfile,
  selected: SelectedCriterion[],
  options?: { criterionSpecific?: boolean; tracer?: QueryTracer },
): SearchQuery[] {
  const t0 = Date.now();
  const objective =
    profile.evaluation_objective !== "unspecified"
      ? profile.evaluation_objective
      : query;
  const queries: SearchQuery[] = [
    {
      id: "q-original",
      kind: "original",
      text: [query, ...decompositionSearchTerms(profile)].filter(Boolean).join(" "),
      objective,
    },
  ];
  if (options?.criterionSpecific !== false) {
    for (const criterion of selected) {
      if (criterion.applicability === "not_applicable") continue;
      const hint = SUBQUERY_HINTS[criterion.id] ?? criterion.question;
      const text = [
        hint,
        profile.evaluator !== "unspecified" ? profile.evaluator : "",
        profile.evaluation_objective !== "unspecified" ? profile.evaluation_objective : "",
        ...(profile.domains?.length ? profile.domains : profile.domain !== "general" ? [profile.domain] : []),
        criterion.evidence_requirements.join(" "),
      ]
        .filter(Boolean)
        .join(" ");
      queries.push({
        id: `q-${criterion.id}`,
        kind: "criterion",
        criterionId: criterion.id,
        text,
        objective: criterion.question,
      });
    }
  }
  void options?.tracer?.stage({
    stage: "query_planning",
    moduleName: "queryPlanner",
    inputSummary: query,
    decision: `${queries.length} search queries`,
    output: queries,
    latencyMs: Date.now() - t0,
  });
  return queries;
}

export function generateGapQueries(
  gaps: SelectedCriterion[],
  query: string,
  profile: QueryProfile,
): SearchQuery[] {
  return gaps.map((gap) => ({
    id: `gap-${gap.id}`,
    kind: "gap" as const,
    criterionId: gap.id,
    objective: gap.question,
    text: [
      gap.question,
      gap.evidence_requirements.join(" "),
      profile.evaluation_objective,
      ...decompositionSearchTerms(profile),
      query,
    ]
      .filter(Boolean)
      .join(" "),
  }));
}
