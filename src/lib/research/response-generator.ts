import type { EvidenceHit } from "@/lib/kb/retrieve";
import type {
  EvidenceMatrix,
  QueryProfile,
  SelectedCriterion,
} from "@/lib/research/types";
import { completeText } from "@/lib/research/llm";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

function formatEvidence(hits: EvidenceHit[]): string {
  return hits
    .slice(0, 12)
    .map(
      (hit, i) =>
        `[${i + 1}] (${hit.citationKey}) ${hit.title} | section=${hit.sectionPath ?? "unknown"}\n${hit.text.slice(0, 1800)}`,
    )
    .join("\n\n");
}

function formatMatrix(matrix: EvidenceMatrix): string {
  return matrix.rows
    .map(
      (row) =>
        `${row.criterionId} [${row.applicability}/${row.status}/${row.contextFit ?? "unspecified"}]: ${row.question} — ${row.notes}${row.missingEvidence ? ` Missing: ${row.missingEvidence}` : ""}`,
    )
    .join("\n");
}

export function retrievalOnlyAnswer(
  hits: EvidenceHit[],
  matrix: EvidenceMatrix,
): string {
  const unresolved = matrix.rows
    .filter(
      (row) =>
        row.applicability === "required" &&
        (row.status === "missing" || row.status === "partial" || row.status === "conflicting"),
    )
    .map((row) => `${row.criterionId} (${row.status})`);
  const bullets = hits
    .slice(0, 4)
    .map((hit, i) => `[${i + 1}] ${hit.title}: ${hit.text.slice(0, 220)}…`)
    .join("\n");
  return [
    "Retrieved evidence for the selected rubric criteria. The server does not see OPENAI_API_KEY, so this turn shows sources and the evidence matrix only.",
    unresolved.length
      ? `Unresolved required criteria: ${unresolved.join(", ")}.`
      : "No required gaps were recorded after retrieval.",
    "",
    bullets,
  ].join("\n");
}

export async function synthesizeAnswer(input: {
  query: string;
  profile: QueryProfile;
  selected: SelectedCriterion[];
  matrix: EvidenceMatrix;
  hits: EvidenceHit[];
  tracer?: QueryTracer;
  budget?: BudgetState;
  revisionNotes?: string;
}): Promise<{ answer: string; model: string | null }> {
  const t0 = Date.now();
  const generated = await completeText({
    stage: input.revisionNotes ? "revision" : "synthesis",
    tracer: input.tracer,
    budget: input.budget,
    system: [
      "You are EvalsPulse, a rubric-guided AI evaluation research assistant.",
      "Use ONLY the provided evidence snippets.",
      "Each factual claim should cite the supporting snippet as [n].",
      "Explain metric rationale, evaluator failure modes, transfer limitations, and practitioner validation steps when those criteria are in scope.",
      "Disclose unresolved gaps and conflicts. Do not invent evidence.",
      "If a required criterion is missing or partial, say that retrieval did not establish the claim for this query.",
      "Distinguish general evaluation evidence from evidence that applies to the query domain.",
    ].join(" "),
    context: {
      evidenceIds: input.hits.slice(0, 12).map((hit) => hit.chunkId),
      excerptChars: input.hits.slice(0, 12).map((hit) => Math.min(hit.text.length, 1800)),
      truncated: input.hits.length > 12 || input.hits.some((hit) => hit.text.length > 1800),
    },
    user: [
      `Question: ${input.query}`,
      `Profile: ${JSON.stringify(input.profile)}`,
      `Selected criteria:\n${input.selected
        .filter((row) => row.applicability !== "not_applicable")
        .map((row) => `${row.id} (${row.applicability}): ${row.question}`)
        .join("\n")}`,
      `Evidence matrix:\n${formatMatrix(input.matrix)}`,
      `Evidence:\n${formatEvidence(input.hits)}`,
      input.revisionNotes ? `Verifier notes:\n${input.revisionNotes}` : "",
      "Write a grounded answer with [n] citations.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  const answer =
    generated?.text ?? retrievalOnlyAnswer(input.hits, input.matrix);
  await input.tracer?.stage({
    stage: input.revisionNotes ? "revision" : "synthesis",
    moduleName: "responseGenerator",
    inputSummary: input.query,
    decision: generated ? "generated grounded answer" : "retrieval-only answer",
    output: { chars: answer.length },
    latencyMs: Date.now() - t0,
  });
  return { answer, model: generated?.model ?? null };
}

export async function baselineLlmAnswer(input: {
  query: string;
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<{ answer: string; model: string | null }> {
  const generated = await completeText({
    stage: "synthesis",
    tracer: input.tracer,
    budget: input.budget,
    system:
      "You are a general assistant answering an AI evaluation research question from model knowledge only. Do not claim paper citations you cannot support.",
    user: input.query,
  });
  return {
    answer:
      generated?.text ??
      "No model is configured, and configuration A does not retrieve corpus evidence.",
    model: generated?.model ?? null,
  };
}
