import type { EvidenceMatrix, SelectedCriterion } from "@/lib/research/types";
import { identifyRequiredEvidenceGaps } from "@/lib/research/evidence-matrix";
import type { QueryTracer } from "@/lib/research/tracer";

export function detectRequiredGaps(
  selected: SelectedCriterion[],
  matrix: EvidenceMatrix,
  tracer?: QueryTracer,
): SelectedCriterion[] {
  const t0 = Date.now();
  const gaps = identifyRequiredEvidenceGaps(selected, matrix);
  void tracer?.stage({
    stage: "gap_detection",
    moduleName: "gapDetector",
    inputSummary: `${matrix.rows.length} matrix rows`,
    decision: gaps.length ? gaps.map((gap) => gap.id).join(", ") : "no required gaps",
    output: gaps,
    latencyMs: Date.now() - t0,
  });
  return gaps;
}
