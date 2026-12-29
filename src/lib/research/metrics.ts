import { prisma } from "@/lib/db/prisma";
import { rationaleContradictsStatus } from "@/lib/research/rubric-selector";
import type { CriterionApplicability } from "@/lib/research/types";

export type ResearchMetrics = {
  traces: number;
  contextContaminationRate: number;
  rubricContradictionRate: number;
  evidenceDisplacementRate: number;
  sufficiencyRegressionRate: number;
  verificationRecoveryRate: number;
  unsupportedClaimEscapeRate: number;
  costPerVerifiedAnswer: number | null;
};

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function rate(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

export async function computeResearchMetrics(limit = 200): Promise<ResearchMetrics> {
  const traces = await prisma.chatTrace.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { stages: true, calls: true },
  });

  let contaminated = 0;
  let resolutionCount = 0;
  let rubricRows = 0;
  let rubricContradictions = 0;
  let diffs = 0;
  let displaced = 0;
  let sufficiencyChecks = 0;
  let regressions = 0;
  let revised = 0;
  let recovered = 0;
  let finalized = 0;
  let escaped = 0;
  let verifiedCost = 0;
  let verifiedAnswers = 0;

  for (const trace of traces) {
    for (const stage of trace.stages) {
      const output = parseJson(stage.outputJson) as Record<string, unknown> | null;
      const detail = (output && typeof output.detail === "object" && output.detail
        ? output.detail
        : output) as Record<string, unknown> | null;
      if (stage.stage === "follow_up_resolution" && detail) {
        resolutionCount += 1;
        const original = String(detail.originalQuery ?? "");
        const rewritten = String(detail.rewrittenQuery ?? "");
        if (rewritten !== original && detail.kind === "new_topic") contaminated += 1;
        if (rewritten !== original && detail.contextDependency === false) contaminated += 1;
      }
      if (stage.stage === "rubric_selection" && detail) {
        const criteria = Array.isArray(detail.criteria) ? detail.criteria : Array.isArray(detail) ? detail : [];
        for (const row of criteria) {
          if (!row || typeof row !== "object") continue;
          const item = row as { applicability?: string; reason?: string };
          if (!item.applicability || !item.reason) continue;
          rubricRows += 1;
          if (rationaleContradictsStatus(item.applicability as CriterionApplicability, item.reason)) {
            rubricContradictions += 1;
          }
        }
      }
      if (stage.stage === "evidence_diff" && detail) {
        diffs += 1;
        const removed = Array.isArray(detail.removedIds) ? detail.removedIds.length : 0;
        if (removed > 0) displaced += 1;
        const previous = Array.isArray(detail.previousStatus) ? detail.previousStatus.map(String) : [];
        const next = Array.isArray(detail.nextStatus) ? detail.nextStatus.map(String) : [];
        sufficiencyChecks += 1;
        const worsened = previous.some((item) => {
          const [id, status] = item.split(":");
          const later = next.find((entry) => entry.startsWith(`${id}:`));
          return (status === "supported" || status === "partial") && later?.endsWith(":missing");
        });
        if (worsened) regressions += 1;
      }
      if (stage.stage === "claim_reverify") revised += 1;
      if (stage.stage === "claim_lifecycle" && detail) {
        finalized += 1;
        const escapedIds = Array.isArray(detail.escaped) ? detail.escaped : [];
        if (escapedIds.length) escaped += 1;
        if (trace.stages.some((item) => item.stage === "claim_reverify") && escapedIds.length === 0) {
          recovered += 1;
        }
      }
    }
    if (trace.mode === "grounded" || trace.mode === "qualified") {
      verifiedAnswers += 1;
      verifiedCost += trace.calls.reduce((sum, call) => {
        const prompt = call.promptTokens ?? 0;
        const completion = call.completionTokens ?? 0;
        return sum + (prompt * 0.15 + completion * 0.6) / 1_000_000;
      }, 0);
    }
  }

  return {
    traces: traces.length,
    contextContaminationRate: rate(contaminated, resolutionCount),
    rubricContradictionRate: rate(rubricContradictions, rubricRows),
    evidenceDisplacementRate: rate(displaced, diffs),
    sufficiencyRegressionRate: rate(regressions, sufficiencyChecks),
    verificationRecoveryRate: rate(recovered, revised),
    unsupportedClaimEscapeRate: rate(escaped, finalized),
    costPerVerifiedAnswer: verifiedAnswers ? verifiedCost / verifiedAnswers : null,
  };
}
