import type {
  EvidenceMatrix,
  EvidenceRecord,
  MatrixRow,
  SelectedCriterion,
} from "@/lib/research/types";
import { fitRank } from "@/lib/research/phenomenon";
import type { QueryTracer } from "@/lib/research/tracer";

const MAX_ROW_EVIDENCE = 8;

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
      evidenceScope: "none",
      contextFit: "none",
      missingEvidence: null,
    })),
  };
}

export function assessEvidence(
  selected: SelectedCriterion[],
  evidence: EvidenceRecord[],
  tracer?: QueryTracer,
  preferDomain?: string | null,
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
        evidenceScope: "none",
        contextFit: "none",
        missingEvidence: null,
      };
    }
    const rowsFor = evidence
      .filter((row) => row.criterionId === criterion.id)
      .sort((a, b) => {
        // Live and knowledge base scores use different scales, so fit decides first.
        const closer = fitRank(a.phenomenonFit) - fitRank(b.phenomenonFit) || b.score - a.score;
        if (!preferDomain || preferDomain === "general") return closer;
        const pattern =
          preferDomain === "healthcare"
            ? /\b(health\s*care|healthcare|clinical (?:evaluation|setting|nlp|llm|trial)|medical (?:evaluation|llm|ai|nlp)|biomedical evaluation)\b/i
            : new RegExp(preferDomain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const aHit = pattern.test(`${a.title} ${a.excerpt}`) ? 1 : 0;
        const bHit = pattern.test(`${b.title} ${b.excerpt}`) ? 1 : 0;
        return bHit - aHit || closer;
      });
    const covered = new Set(rowsFor.flatMap((row) => row.matchedRequirements));
    const needed = Math.min(2, criterion.evidence_requirements.length);
    let status: MatrixRow["status"] = "missing";
    if (rowsFor.length > 0 && hasConflict(rowsFor)) status = "conflicting";
    else if (covered.size >= needed || rowsFor.length >= 2) {
      status = "supported";
    } else if (rowsFor.length > 0) status = "partial";
    const matched = [...covered];
    const notes =
      status === "missing"
        ? "No retrieved passage matched this question or its evidence requirements. Missing does not mean no research exists."
        : status === "conflicting"
          ? `${rowsFor.length} passages were linked, but they disagree with each other about this claim.`
          : status === "supported"
            ? `${rowsFor.length} passage${rowsFor.length === 1 ? " was" : "s were"} linked and covered ${matched.join(", ") || "the question terms"}.`
            : `${rowsFor.length} passage${rowsFor.length === 1 ? " was" : "s were"} linked, but ${rowsFor.length === 1 ? "it" : "they"} covered only ${matched.join(", ") || "question terms"}, short of ${needed} required matches.`;
    return {
      criterionId: criterion.id,
      question: criterion.question,
      applicability: criterion.applicability,
      status,
      evidence: rowsFor.slice(0, MAX_ROW_EVIDENCE),
      notes,
      evidenceScope: rowsFor.length ? "general" : "none",
      contextFit: rowsFor.length ? "indirect" : "none",
      missingEvidence: null,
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
