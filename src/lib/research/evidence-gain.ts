import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { EvidenceMatrix } from "@/lib/research/types";

export type EvidenceGain = {
  supported: number;
  partial: number;
  domainPassages: number;
  papers: number;
};

export function measureEvidence(matrix: EvidenceMatrix, hits: EvidenceHit[]): EvidenceGain {
  const required = matrix.rows.filter((row) => row.applicability === "required");
  const papers = new Set(
    hits.map((hit) => hit.arxivId || hit.citationKey).filter(Boolean),
  );
  return {
    supported: required.filter((row) => row.status === "supported").length,
    partial: required.filter((row) => row.status === "partial").length,
    domainPassages: matrix.rows.reduce(
      (count, row) => count + (row.evidenceScope === "target-domain" ? row.evidence.length : 0),
      0,
    ),
    papers: papers.size,
  };
}

export function evidenceImproved(before: EvidenceGain, after: EvidenceGain): boolean {
  return (
    after.supported > before.supported ||
    after.partial > before.partial ||
    after.domainPassages > before.domainPassages ||
    after.papers > before.papers
  );
}

export function formatEvidenceGain(before: EvidenceGain, after: EvidenceGain): string {
  return [
    `supported ${before.supported} -> ${after.supported}`,
    `partial ${before.partial} -> ${after.partial}`,
    `domain passages ${before.domainPassages} -> ${after.domainPassages}`,
    `papers ${before.papers} -> ${after.papers}`,
  ].join("; ");
}
