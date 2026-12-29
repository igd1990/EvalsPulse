import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { EvidenceMatrix } from "@/lib/research/types";

export type EvidenceGain = {
  supported: number;
  partial: number;
  domainPassages: number;
  phenomenonPassages: number;
  papers: number;
};

const PHENOMENON =
  /\b(formatting|prompt|judge|evaluator|consistency|hallucination|metric|rubric|agreement)\b/i;

export function measureEvidence(
  matrix: EvidenceMatrix,
  hits: EvidenceHit[],
  query = "",
): EvidenceGain {
  const required = matrix.rows.filter((row) => row.applicability === "required");
  const papers = new Set(
    hits.map((hit) => hit.arxivId || hit.citationKey).filter(Boolean),
  );
  const phenomenonTerms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 4);
  return {
    supported: required.filter((row) => row.status === "supported").length,
    partial: required.filter((row) => row.status === "partial").length,
    domainPassages: matrix.rows.reduce(
      (count, row) => count + (row.evidenceScope === "target-domain" ? row.evidence.length : 0),
      0,
    ),
    phenomenonPassages: hits.filter((hit) => {
      const blob = `${hit.title} ${hit.text}`.toLowerCase();
      if (PHENOMENON.test(blob) && phenomenonTerms.some((term) => blob.includes(term))) return true;
      return phenomenonTerms.filter((term) => blob.includes(term)).length >= 2;
    }).length,
    papers: papers.size,
  };
}

export function diffEvidenceIds(before: string[], after: string[]) {
  const previous = new Set(before);
  const next = new Set(after);
  return {
    previousIds: before,
    addedIds: after.filter((id) => !previous.has(id)),
    removedIds: before.filter((id) => !next.has(id)),
  };
}

export function evidenceImproved(before: EvidenceGain, after: EvidenceGain): boolean {
  return (
    after.supported > before.supported ||
    after.partial > before.partial ||
    after.domainPassages > before.domainPassages ||
    after.phenomenonPassages > before.phenomenonPassages ||
    after.papers > before.papers
  );
}

export function formatEvidenceGain(before: EvidenceGain, after: EvidenceGain): string {
  return [
    `supported ${before.supported} -> ${after.supported}`,
    `partial ${before.partial} -> ${after.partial}`,
    `domain passages ${before.domainPassages} -> ${after.domainPassages}`,
    `phenomenon passages ${before.phenomenonPassages} -> ${after.phenomenonPassages}`,
    `papers ${before.papers} -> ${after.papers}`,
  ].join("; ");
}
