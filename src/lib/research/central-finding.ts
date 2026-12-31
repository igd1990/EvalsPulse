import type { EvidenceHit } from "@/lib/kb/retrieve";
import { claimOverlaps } from "@/lib/research/claim-lifecycle";
import { fitRank, isFinding, reportedResult, type PhenomenonFocus } from "@/lib/research/phenomenon";
import type { EvidenceMatrix, RejectedClaim } from "@/lib/research/types";

/** Required rubrics still open once a finding is in hand, other than the ones that cover the phenomenon. */
export function secondaryGaps(
  matrix: EvidenceMatrix,
  focus: PhenomenonFocus | null,
  hits: EvidenceHit[],
): string[] {
  if (!focus?.criterionIds.length || !hits.some((hit) => isFinding(hit.phenomenonFit))) return [];
  return matrix.rows
    .filter(
      (row) =>
        row.applicability === "required" &&
        row.status !== "supported" &&
        row.status !== "not_applicable" &&
        !focus.criterionIds.includes(row.criterionId),
    )
    .map((row) => row.criterionId);
}

/** The closest finding in the paper's own words, unless the answer already cites a finding. */
export function missingCentralFinding(
  answer: string,
  focus: PhenomenonFocus | null,
  hits: EvidenceHit[],
  rejected: RejectedClaim[] = [],
): string | null {
  if (!focus) return null;
  const cited = new Set([...answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1])));
  if (hits.some((hit, index) => cited.has(index + 1) && isFinding(hit.phenomenonFit))) return null;
  const closestFirst = [...hits.entries()].sort(([, a], [, b]) => fitRank(a.phenomenonFit) - fitRank(b.phenomenonFit));
  for (const [index, hit] of closestFirst) {
    if (!isFinding(hit.phenomenonFit) || hit.passageRole === "table") continue;
    const quote = reportedResult(hit, focus);
    if (!quote || rejected.some((item) => claimOverlaps(quote, item.claim))) continue;
    return `Main finding: "${quote}" [${index + 1}]`;
  }
  return null;
}
