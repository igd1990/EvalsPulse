import type {
  EvidenceMatrix,
  EvidenceRecord,
  MatrixRow,
  SelectedCriterion,
} from "@/lib/research/types";
import type { QueryTracer } from "@/lib/research/tracer";

function excerptPolarity(text: string): "positive" | "negative" | "mixed" | "none" {
  const hay = text.toLowerCase();
  const negative =
    /\b(unreliable|does not (?:reliably )?agree|fails to|no better than|worse than|disagrees with)\b/.test(
      hay,
    );
  const positive =
    /\b(reliable (?:evaluator|judge)|high agreement|agrees with human|outperforms|strong agreement)\b/.test(
      hay,
    );
  if (negative && positive) return "mixed";
  if (negative) return "negative";
  if (positive) return "positive";
  return "none";
}

function hasConflict(rows: EvidenceRecord[]): boolean {
  const positivePapers = new Set<string>();
  const negativePapers = new Set<string>();
  for (const row of rows) {
    const paper = row.arxivId || row.citationKey;
    const polarity = excerptPolarity(row.excerpt);
    if (polarity === "positive" || polarity === "mixed") positivePapers.add(paper);
    if (polarity === "negative" || polarity === "mixed") negativePapers.add(paper);
  }
  for (const paper of positivePapers) {
    for (const other of negativePapers) {
      if (paper !== other) return true;
    }
  }
  return false;
}

export function initializeMatrix(selected: SelectedCriterion[]): EvidenceMatrix {
  return {
    rows: selected.map((criterion) => ({
      criterionId: criterion.id,
      question: criterion.question,
      applicability: criterion.applicability,
      status:
        criterion.applicability === "not_applicable" ? "not_applicable" : "missing",
      evidence: [],
      notes:
        criterion.applicability === "not_applicable"
          ? criterion.reason
          : "No evidence assessed yet.",
    })),
  };
}

export function assessEvidence(
  selected: SelectedCriterion[],
  evidence: EvidenceRecord[],
  tracer?: QueryTracer,
): EvidenceMatrix {
  const t0 = Date.now();
  const rows: MatrixRow[] = selected.map((criterion) => {
    if (criterion.applicability === "not_applicable") {
      return {
        criterionId: criterion.id,
        question: criterion.question,
        applicability: criterion.applicability,
        status: "not_applicable",
        evidence: [],
        notes: criterion.reason,
      };
    }
    const rowsFor = evidence.filter((row) => row.criterionId === criterion.id);
    const covered = new Set(rowsFor.flatMap((row) => row.matchedRequirements));
    let status: MatrixRow["status"] = "missing";
    if (rowsFor.length > 0 && hasConflict(rowsFor)) status = "conflicting";
    else if (covered.size >= Math.min(2, criterion.evidence_requirements.length) || rowsFor.length >= 2) {
      status = "supported";
    } else if (rowsFor.length > 0) status = "partial";
    return {
      criterionId: criterion.id,
      question: criterion.question,
      applicability: criterion.applicability,
      status,
      evidence: rowsFor.slice(0, 6),
      notes:
        status === "missing"
          ? "Retrieval did not establish this claim. Missing does not mean no research exists."
          : `${rowsFor.length} evidence records; matched ${[...covered].join(", ") || "question terms"}.`,
    };
  });
  const matrix = { rows };
  void tracer?.stage({
    stage: "evidence_matrix",
    moduleName: "evidenceMatrix",
    inputSummary: `${evidence.length} evidence records`,
    decision: rows.map((row) => `${row.criterionId}:${row.status}`).join(", "),
    output: matrix,
    latencyMs: Date.now() - t0,
  });
  return matrix;
}

export function identifyRequiredEvidenceGaps(
  selected: SelectedCriterion[],
  matrix: EvidenceMatrix,
): SelectedCriterion[] {
  const missing = new Set(
    matrix.rows
      .filter(
        (row) =>
          row.status === "missing" ||
          row.status === "partial" ||
          row.status === "conflicting",
      )
      .map((row) => row.criterionId),
  );
  return selected.filter(
    (row) => row.applicability === "required" && missing.has(row.id),
  );
}
