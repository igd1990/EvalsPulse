import { loadRegistry } from "@/lib/research/registry";
import type {
  CriterionApplicability,
  QueryProfile,
  RubricQuestion,
  SelectedCriterion,
} from "@/lib/research/types";
import { completeJson } from "@/lib/research/llm";
import { isNamedPhenomenon, phenomenonFocus } from "@/lib/research/phenomenon";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

const ASKS_ABOUT_METRICS = /\b(metrics?|precision|recall|agreement|kappa|accuracy)\b/;

function heuristicApplicability(
  rubric: RubricQuestion,
  profile: QueryProfile,
  query: string,
): { applicability: CriterionApplicability; reason: string } {
  const q = query.toLowerCase();
  const intentHit = rubric.applicable_intents.includes(profile.intent);
  const pairwise = isPairwiseOrderQuestion(q);

  const requiredByKeyword: Record<string, RegExp> = {
    EQ02: ASKS_ABOUT_METRICS,
    EQ03: /\b(hallucinations?|failure detection|false positives?|false negatives?|precision|recall)\b/,
    EQ04: /\b(human (labels?|judgments?|agreement)|agree with human)\b/,
    EQ05: /\b(pairwise|swap(?:ping)?|position bias|answer order|response order|order of (?:the |two )?answers)\b/,
    EQ06: /\b(superficial|tone|length|longer|verbosity|engaging|formatting|wording|phrasing|prompt templates?)\b/,
    EQ07: /\b(fail|failures?|blind spots?|reliable|reliability|bias)\b/,
    EQ09: /\b(ground truth|labels?|annotat|hallucinations?)\b/,
    EQ11: /\b(adversarial|attack|robust)\b/,
    EQ08: /\b(consistent|consistency|self-agreement|repeated judgments?|repeatability)\b/,
    EQ12: /\b(transfer|transferability|across (?:domains|models|tasks|healthcare|aerospace)|out[- ]of[- ]domain)\b/,
    EQ13: /\b(data selection|which cases|include)\b/,
    EQ14: /\b(abstain|abstentions?|invalid outputs?|exceptions?)\b/,
    EQ15: /\b(aggregat|pool)\b/,
    EQ16: /\b(confidence|calibrat|trust)\b/,
    EQ18: /\b(coverage|rubric)\b/,
    EQ19: /\b(error bars?|uncertainty|confidence interval|statistical)\b/,
    EQ20: /\b(comparable|comparability|across papers|protocol)\b/,
  };

  if (rubric.id === "EQ05" && !pairwise) {
    return {
      applicability: "not_applicable",
      reason: "Order sensitivity applies to pairwise or comparative judgments.",
    };
  }
  if (rubric.id === "EQ06" && isEmbeddingFormatQuestion(profile, q)) {
    return {
      applicability: "not_applicable",
      reason: "Judge formatting sensitivity does not apply to an embedding-model question.",
    };
  }
  if (
    rubric.id === "EQ06" &&
    (profile.phenomenon ?? []).some((item) => /format/i.test(item)) &&
    (profile.researchTarget ?? []).some((item) => /judge|evaluator/i.test(item))
  ) {
    return {
      applicability: "required",
      reason: "The query asks whether prompt formatting changes an LLM judge result.",
    };
  }
  if (requiredByKeyword[rubric.id]?.test(q)) {
    return {
      applicability: "required",
      reason: `The query asks about ${rubric.id === "EQ08" ? "evaluator consistency" : rubric.id === "EQ12" ? "transfer across settings" : rubric.question.replace(/\?$/, "").toLowerCase()}.`,
    };
  }
  if (
    profile.intent === "evaluator_selection" &&
    ["EQ02", "EQ03", "EQ07", "EQ09", "EQ12"].includes(rubric.id)
  ) {
    return {
      applicability: "required",
      reason: "Evaluator selection requires metric, failure, ground-truth, and transfer evidence.",
    };
  }
  if (
    profile.intent === "evaluation_design" &&
    ["EQ01", "EQ02", "EQ18"].includes(rubric.id)
  ) {
    return {
      applicability: "required",
      reason: "Evaluation-design queries require the objective, metrics, and coverage.",
    };
  }
  if (
    (profile.intent === "evaluator_selection" || profile.intent === "evaluator_reliability") &&
    rubric.id === "EQ12" &&
    /\brag\b/i.test(query)
  ) {
    return {
      applicability: "required",
      reason: "A reliability question about a RAG application requires transfer evidence.",
    };
  }
  if (profile.intent === "metric_selection" && rubric.id === "EQ02") {
    return {
      applicability: "required",
      reason: "Metric-selection queries require EQ02.",
    };
  }
  if (
    (profile.intent === "evaluator_reliability" || profile.intent === "evaluator_comparison") &&
    rubric.id === "EQ02"
  ) {
    return {
      applicability: "required",
      reason: "Reliability and comparison questions require the evaluation metrics.",
    };
  }
  if (profile.intent === "failure_detection" && rubric.id === "EQ03") {
    return {
      applicability: "required",
      reason: "Failure-detection queries require EQ03.",
    };
  }
  if (profile.intent === "evaluator_selection" && ["EQ16", "EQ19"].includes(rubric.id)) {
    return {
      applicability: "supporting",
      reason: "Evaluator selection benefits from uncertainty evidence.",
    };
  }
  if (intentHit) {
    return { applicability: "supporting", reason: `Intent ${profile.intent} supports ${rubric.id}.` };
  }
  return {
    applicability: "not_applicable",
    reason: `Intent ${profile.intent} does not activate ${rubric.id}.`,
  };
}

export async function selectApplicableRubrics(
  profile: QueryProfile,
  query: string,
  options?: {
    mode?: "dynamic" | "all";
    tracer?: QueryTracer;
    budget?: BudgetState;
  },
): Promise<SelectedCriterion[]> {
  const t0 = Date.now();
  const registry = loadRegistry();
  if (options?.mode === "all") {
    const selected = registry.map((rubric) => ({
      id: rubric.id,
      applicability: "required" as const,
      reason: "Static configuration uses all 20 registry questions.",
      question: rubric.question,
      evidence_requirements: rubric.evidence_requirements,
    }));
    await options.tracer?.stage({
      stage: "rubric_selection",
      moduleName: "rubricSelector",
      inputSummary: profile.intent,
      decision: "selected all 20 criteria",
      output: selected,
      latencyMs: Date.now() - t0,
    });
    return selected;
  }

  const llm = await completeJson<{
    criteria?: Array<{ id: string; applicability: CriterionApplicability; reason?: string }>;
  }>({
    stage: "rubric_selection",
    tracer: options?.tracer,
    budget: options?.budget,
    system: [
      "Select evaluation rubric criteria for the query profile.",
      "Return JSON {criteria:[{id, applicability, reason}]}.",
      "applicability is required, supporting, or not_applicable.",
      "Mark a criterion required when missing it would hide an important evaluation consideration.",
    ].join(" "),
    user: JSON.stringify({ profile, query, registry }),
  });

  const byId = new Map(
    (llm?.criteria ?? []).map((row) => [row.id, row] as const),
  );
  const selected: SelectedCriterion[] = registry.map((rubric) => {
    const llmRow = byId.get(rubric.id);
    const heuristic = heuristicApplicability(rubric, profile, query);
    const llmApplicability =
      llmRow?.applicability === "required" ||
      llmRow?.applicability === "supporting" ||
      llmRow?.applicability === "not_applicable"
        ? llmRow.applicability
        : null;
    const applicability: CriterionApplicability =
      heuristic.applicability === "required"
        ? "required"
        : llmApplicability === "required"
          ? heuristic.applicability
          : llmApplicability ?? heuristic.applicability;
    const llmReason = llmRow?.reason?.trim() ?? "";
    const reason = alignedReason(applicability, heuristic, llmReason);
    return {
      id: rubric.id,
      applicability,
      reason,
      question: rubric.question,
      evidence_requirements: rubric.evidence_requirements,
    };
  });

  // Failure-detection queries must keep EQ03; missing it is a selector failure.
  requireFailureDetection(selected, profile, query);
  requireHypothesisCriterion(selected, query, profile);
  narrowMetricCriterion(selected, query, profile);

  const provenance = registry.map((rubric) => {
    const llmRow = byId.get(rubric.id);
    const heuristic = heuristicApplicability(rubric, profile, query);
    const final = selected.find((row) => row.id === rubric.id);
    const overridden = Boolean(final && final.applicability !== heuristic.applicability);
    return {
      id: rubric.id,
      modelStatus: llmRow?.applicability ?? null,
      modelRationale: llmRow?.reason?.trim() || null,
      heuristicRule: heuristic.reason,
      heuristicStatus: heuristic.applicability,
      previousStatus: heuristic.applicability,
      overriddenStatus: overridden ? final?.applicability ?? null : null,
      overrideRationale: overridden ? final?.reason ?? null : null,
      finalApplicability: final?.applicability ?? heuristic.applicability,
      expectedEvidenceType: rubric.evidence_requirements,
    };
  });

  await options?.tracer?.stage({
    stage: "rubric_selection",
    moduleName: "rubricSelector",
    inputSummary: `${profile.intent} | ${query}`,
    decision: selected
      .filter((row) => row.applicability !== "not_applicable")
      .map((row) => `${row.id}:${row.applicability}`)
      .join(", "),
    output: { criteria: selected, provenance },
    latencyMs: Date.now() - t0,
  });
  return selected;
}

function isPairwiseOrderQuestion(query: string): boolean {
  if (/\blong[- ]context\b/.test(query) || /\bin order to\b/.test(query)) {
    return /\b(pairwise|swap(?:ping)?|position bias|answer order|response order)\b/.test(query);
  }
  return /\b(pair|versus|vs\.?|compare|order|position|swap)\b/.test(query);
}

function isEmbeddingFormatQuestion(profile: QueryProfile, query: string): boolean {
  return (
    (profile.researchTarget ?? []).some((item) => /embedding/i.test(item)) ||
    /\bembedding models?\b/.test(query)
  );
}

function alignedReason(
  applicability: CriterionApplicability,
  heuristic: { applicability: CriterionApplicability; reason: string },
  llmReason: string,
): string {
  if (!rationaleContradictsStatus(applicability, heuristic.reason) && heuristic.applicability === applicability) {
    return heuristic.reason;
  }
  if (llmReason && !rationaleContradictsStatus(applicability, llmReason)) return llmReason;
  if (applicability === "required") return "Required for this query.";
  if (applicability === "supporting") return "Supporting evidence for this query.";
  return "Not applicable to this query.";
}

function requireHypothesisCriterion(selected: SelectedCriterion[], query: string, profile?: QueryProfile) {
  if (profile && isEmbeddingFormatQuestion(profile, query.toLowerCase())) return;
  if (/\bembedding models?\b/i.test(query)) return;
  if (!/\b(formatting|wording|phrasing|prompt templates?|superficial)\b/i.test(query)) return;
  const eq06 = selected.find((row) => row.id === "EQ06");
  if (!eq06 || eq06.applicability === "required") return;
  eq06.applicability = "required";
  eq06.reason = "The query asks whether prompt formatting or another superficial cue changes the evaluation.";
}

/** A question about one effect on a judge needs evidence of that effect first, not of metric choice. */
function narrowMetricCriterion(selected: SelectedCriterion[], query: string, profile: QueryProfile) {
  const eq02 = selected.find((row) => row.id === "EQ02");
  if (eq02?.applicability !== "required" || ASKS_ABOUT_METRICS.test(query.toLowerCase())) return;
  if (["metric_selection", "evaluator_selection", "evaluator_comparison"].includes(profile.intent)) return;
  const focus = phenomenonFocus(query, profile);
  if (!isNamedPhenomenon(focus)) return;
  const aboutJudge = /\b(?:judges?|evaluators?)\b/i.test(`${query} ${(profile.researchTarget ?? []).join(" ")}`);
  if (profile.intent !== "evaluator_reliability" && !aboutJudge) return;
  // Something required must still cover the effect itself.
  if (!selected.some((row) => row.applicability === "required" && focus.criterionIds.includes(row.id))) return;
  eq02.applicability = "supporting";
  eq02.reason = `The query asks about ${focus.label}, so metric choice is background.`;
}

function requireFailureDetection(selected: SelectedCriterion[], profile: QueryProfile, query: string) {
  if (
    !(profile.intent === "failure_detection" || /hallucinations?|false negatives?|precision/i.test(query)) ||
    selected.find((row) => row.id === "EQ03")?.applicability !== "not_applicable"
  ) {
    return;
  }
  const eq03 = selected.find((row) => row.id === "EQ03");
  if (eq03) {
    eq03.applicability = "required";
    eq03.reason = "Failure-detection queries require EQ03.";
  }
}

export function selectRubricsByRule(profile: QueryProfile, query: string): SelectedCriterion[] {
  const selected = loadRegistry().map((rubric) => {
    const heuristic = heuristicApplicability(rubric, profile, query);
    return {
      id: rubric.id,
      applicability: heuristic.applicability,
      reason: heuristic.reason,
      question: rubric.question,
      evidence_requirements: rubric.evidence_requirements,
    } satisfies SelectedCriterion;
  });
  requireFailureDetection(selected, profile, query);
  requireHypothesisCriterion(selected, query, profile);
  narrowMetricCriterion(selected, query, profile);
  return selected;
}

export function rationaleContradictsStatus(applicability: CriterionApplicability, reason: string): boolean {
  if (applicability === "required" && /\b(does not|not applicable|does not concern|does not ask)\b/i.test(reason)) {
    return true;
  }
  if (
    applicability === "supporting" &&
    /\b(does not activate|not applicable|does not concern|does not ask)\b/i.test(reason)
  ) {
    return true;
  }
  if (applicability === "not_applicable" && /\b(required|must include)\b/i.test(reason)) {
    return true;
  }
  return false;
}

export function freezeCriteria(selected: SelectedCriterion[]): SelectedCriterion[] {
  return selected.map((row) => ({ ...row }));
}
