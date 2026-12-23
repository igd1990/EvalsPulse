import { completeJson } from "@/lib/research/llm";
import type { QueryProfile, SelectedCriterion } from "@/lib/research/types";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

function heuristicGeneratedRubrics(
  query: string,
  profile: QueryProfile,
): SelectedCriterion[] {
  const questions = [
    {
      id: "G01",
      question: `What evidence shows how ${profile.evaluator} performs on ${profile.evaluation_objective}?`,
      evidence_requirements: ["accuracy", "agreement", "error"],
    },
    {
      id: "G02",
      question: `Which metrics and labels are used to judge ${profile.task}?`,
      evidence_requirements: ["metric", "label", "dataset"],
    },
    {
      id: "G03",
      question: `What limitations or transfer risks apply in ${profile.domain}?`,
      evidence_requirements: ["limitation", "domain", "generaliz"],
    },
    {
      id: "G04",
      question: `Which failure cases should a practitioner check for this query: ${query.slice(0, 120)}?`,
      evidence_requirements: ["failure", "bias", "robust"],
    },
  ];
  return questions.map((row) => ({
    ...row,
    applicability: "required" as const,
    reason: "Configuration G generated this task-specific criterion.",
  }));
}

export async function generateTaskRubrics(
  query: string,
  profile: QueryProfile,
  options?: { tracer?: QueryTracer; budget?: BudgetState },
): Promise<SelectedCriterion[]> {
  const t0 = Date.now();
  const fallback = heuristicGeneratedRubrics(query, profile);
  const llm = await completeJson<{
    criteria?: Array<{
      question?: string;
      evidence_requirements?: string[];
    }>;
  }>({
    stage: "generated_rubrics",
    tracer: options?.tracer,
    budget: options?.budget,
    system: [
      "Generate 3 to 5 task-specific evaluation criteria for this research query.",
      "Return JSON {criteria:[{question, evidence_requirements}]}.",
      "Do not copy a generic quality checklist. Tie each question to the query.",
    ].join(" "),
    user: JSON.stringify({ query, profile }),
  });
  const generated =
    llm?.criteria
      ?.filter((row) => row.question && row.question.trim())
      .slice(0, 5)
      .map((row, index) => ({
        id: `G${String(index + 1).padStart(2, "0")}`,
        applicability: "required" as const,
        reason: "Configuration G generated this task-specific criterion.",
        question: String(row.question),
        evidence_requirements: (row.evidence_requirements ?? [])
          .map((item) => String(item))
          .filter(Boolean),
      })) ?? [];
  const selected = generated.length >= 3 ? generated : fallback;
  await options?.tracer?.stage({
    stage: "generated_rubrics",
    moduleName: "rubricSelector",
    inputSummary: query,
    decision: `generated ${selected.length} task-specific criteria`,
    output: selected,
    latencyMs: Date.now() - t0,
  });
  return selected;
}
