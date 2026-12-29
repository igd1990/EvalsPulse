import type { EvidenceHit } from "@/lib/kb/retrieve";
import { claimOverlaps, splitAnswerSentences } from "@/lib/research/claim-lifecycle";
import type { EvidenceMatrix, SelectedCriterion, VerificationResult } from "@/lib/research/types";
import { completeJson } from "@/lib/research/llm";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

function heuristicVerify(
  answer: string,
  hits: EvidenceHit[],
  matrix: EvidenceMatrix,
  selected: SelectedCriterion[],
): VerificationResult {
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const unsupported: string[] = [];
  if (hits.length > 0 && cited.length === 0 && !/insufficient|gap|retrieval did not/i.test(answer)) {
    unsupported.push("Answer has no citation markers.");
  }
  for (const n of cited) {
    if (n < 1 || n > hits.length) unsupported.push(`Citation [${n}] is outside the evidence list.`);
  }
  const required = selected.filter((row) => row.applicability === "required");
  const missing = matrix.rows.filter(
    (row) =>
      row.applicability === "required" &&
      (row.status === "missing" || row.status === "partial"),
  );
  const coverage = required
    .filter((row) => answer.includes(row.id) || answer.toLowerCase().includes(row.question.slice(0, 24).toLowerCase()))
    .map((row) => row.id);
  const gapsDisclosed =
    missing.length === 0 || /gap|missing|did not establish|unresolved/i.test(answer);
  const requiresRevision = unsupported.length > 0 || !gapsDisclosed;
  return {
    evidenceSufficient: missing.length === 0,
    contradictionsRepresented:
      !matrix.rows.some((row) => row.status === "conflicting") ||
      /conflict|disagree|mixed/i.test(answer),
    limitationsCommunicated: /limit|transfer|uncertain|gap/i.test(answer) || missing.length === 0,
    unsupportedClaims: unsupported,
    rubricCoverage: coverage,
    requiresRevision,
    notes: requiresRevision
      ? "Revise to cite sources, disclose gaps, and avoid unsupported claims."
      : "Heuristic verifier found no blocking issues.",
  };
}

export async function verifyResponse(input: {
  answer: string;
  selected: SelectedCriterion[];
  matrix: EvidenceMatrix;
  hits: EvidenceHit[];
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<VerificationResult> {
  const t0 = Date.now();
  const fallback = heuristicVerify(input.answer, input.hits, input.matrix, input.selected);
  const llm = await completeJson<Partial<VerificationResult>>({
    stage: "verification",
    tracer: input.tracer,
    budget: input.budget,
    system: [
      "You are an independent verifier for an evaluation-research answer.",
      "Check evidence sufficiency, contradictions, limitations, source support, and rubric coverage.",
      "Return JSON with evidenceSufficient, contradictionsRepresented, limitationsCommunicated, unsupportedClaims, rubricCoverage, requiresRevision, notes.",
      "A second model call is not automatically correct. Flag unsupported claims conservatively.",
      "Reject an answer that treats general evidence as establishing a domain-specific protocol.",
      "Reject a turn when the matrix and the answer disagree about whether a required criterion is established.",
    ].join(" "),
    user: JSON.stringify({
      answer: input.answer,
      matrix: input.matrix.rows.map((row) => ({
        id: row.criterionId,
        question: row.question,
        status: row.status,
        applicability: row.applicability,
        evidenceScope: row.evidenceScope,
        contextFit: row.contextFit,
        missingEvidence: row.missingEvidence,
        excerpts: row.evidence.slice(0, 2).map((item) => item.excerpt.slice(0, 280)),
      })),
      evidence: input.hits.map((hit, i) => ({
        n: i + 1,
        key: hit.citationKey,
        excerpt: hit.text.slice(0, 280),
      })),
    }),
    context: {
      evidenceIds: input.hits.map((hit) => hit.chunkId),
      excerptChars: input.hits.map((hit) => Math.min(hit.text.length, 280)),
      truncated: input.hits.some((hit) => hit.text.length > 280),
    },
  });
  const result: VerificationResult = {
    evidenceSufficient: llm?.evidenceSufficient ?? fallback.evidenceSufficient,
    contradictionsRepresented:
      llm?.contradictionsRepresented ?? fallback.contradictionsRepresented,
    limitationsCommunicated:
      llm?.limitationsCommunicated ?? fallback.limitationsCommunicated,
    unsupportedClaims: Array.isArray(llm?.unsupportedClaims)
      ? llm!.unsupportedClaims!.map(String)
      : fallback.unsupportedClaims,
    rubricCoverage: Array.isArray(llm?.rubricCoverage)
      ? llm!.rubricCoverage!.map(String)
      : fallback.rubricCoverage,
    requiresRevision: Boolean(
      llm?.requiresRevision ?? fallback.requiresRevision,
    ),
    notes: String(llm?.notes || fallback.notes),
  };
  if (fallback.unsupportedClaims.length > 0) {
    result.unsupportedClaims = [
      ...new Set([...result.unsupportedClaims, ...fallback.unsupportedClaims]),
    ];
    result.requiresRevision = true;
  }
  await input.tracer?.stage({
    stage: "verification",
    moduleName: "responseVerifier",
    inputSummary: `${input.answer.length} chars`,
    decision: result.requiresRevision ? "revision required" : "accepted",
    output: result,
    latencyMs: Date.now() - t0,
  });
  return result;
}

export function qualifyAnswer(
  answer: string,
  matrix: EvidenceMatrix,
  verification: VerificationResult,
  hits: EvidenceHit[],
): string {
  const supported = splitAnswerSentences(answer).filter((sentence) => {
    const cites = [...sentence.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
    if (!cites.some((n) => n >= 1 && n <= hits.length)) return false;
    return !verification.unsupportedClaims.some((claim) => claimOverlaps(sentence, claim));
  });
  const gaps = matrix.rows.filter(
    (row) => row.applicability === "required" && row.status !== "supported" && row.status !== "not_applicable",
  );
  const lines = [
    "Verification did not accept the draft, so this reply keeps only claims tied to retrieved passages.",
    supported.length
      ? supported.join(" ")
      : "No sentence in the draft was tied to a retrieved passage.",
  ];
  if (gaps.length) {
    lines.push(
      `Unresolved required gaps: ${gaps.map((row) => `${row.criterionId} (${row.status})`).join(", ")}.`,
    );
  }
  if (verification.unsupportedClaims.length) {
    lines.push("The verifier rejected one or more claims, and those claims were removed from this reply.");
  }
  return lines.join("\n\n");
}

export function finalizeAnswer(
  answer: string,
  matrix: EvidenceMatrix,
  verification: VerificationResult,
): string {
  const gaps = matrix.rows.filter(
    (row) => row.applicability === "required" && (row.status === "missing" || row.status === "partial"),
  );
  const conflicts = matrix.rows.filter((row) => row.status === "conflicting");
  const extras: string[] = [];
  if (gaps.length && !/unresolved|gap|did not establish/i.test(answer)) {
    extras.push(
      `Unresolved evidence gaps: ${gaps.map((row) => `${row.criterionId} (${row.status})`).join(", ")}. Missing means this retrieval did not establish the claim.`,
    );
  }
  if (conflicts.length && !/conflict/i.test(answer)) {
    extras.push(
      `Conflicting evidence: ${conflicts.map((row) => row.criterionId).join(", ")}.`,
    );
  }
  if (verification.unsupportedClaims.length) {
    extras.push(`Verifier flags: ${verification.unsupportedClaims.join(" ")}`);
  }
  return extras.length ? `${answer}\n\n${extras.join("\n")}` : answer;
}
