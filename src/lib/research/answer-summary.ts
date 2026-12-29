import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { EvidenceMatrix } from "@/lib/research/types";
import { getLlmConfig } from "@/lib/llm/openai";
import { completeText } from "@/lib/research/llm";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

function formatPassages(hits: EvidenceHit[]): string {
  return hits
    .slice(0, 8)
    .map(
      (hit, i) =>
        `[${i + 1}] (${hit.citationKey}) ${hit.title}\n${hit.text.slice(0, 900)}`,
    )
    .join("\n\n");
}

function formatMatrix(matrix: EvidenceMatrix): string {
  return matrix.rows
    .filter((row) => row.applicability !== "not_applicable")
    .map(
      (row) =>
        `${row.criterionId} [${row.status}]: ${row.question} — ${row.notes}`,
    )
    .join("\n");
}

/** Short LLM blurb of a finalized research answer; empty when skipped or on failure. */
export async function generateAnswerSummary(input: {
  question: string;
  answer: string;
  matrix: EvidenceMatrix;
  hits: EvidenceHit[];
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<string> {
  if (!getLlmConfig()) return "";
  const generated = await completeText({
    stage: "answer_summary",
    tracer: input.tracer,
    budget: input.budget,
    system: [
      "You write a very short plain-language summary of an AI evaluation research answer.",
      "Use ONLY the provided question, finalized answer, evidence matrix, and cited passages.",
      "Do not introduce claims, numbers, or paper names that are not already in the finalized answer.",
      "Write 2–4 sentences, no markdown, no [n] citation markers, no preamble.",
    ].join(" "),
    user: [
      `Question: ${input.question}`,
      `Finalized answer:\n${input.answer}`,
      `Evidence matrix:\n${formatMatrix(input.matrix) || "(none)"}`,
      `Cited passages:\n${formatPassages(input.hits) || "(none)"}`,
      "Write the summary.",
    ].join("\n\n"),
  });
  return generated?.text?.replace(/\s+/g, " ").trim() ?? "";
}