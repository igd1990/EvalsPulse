import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { ArxivCandidate } from "@/lib/kb/arxiv-search";
import type { QueryProfile, SelectedCriterion } from "@/lib/research/types";

export type RankedCandidate = ArxivCandidate & {
  score: number;
  relevance: number;
  gapCoverage: number;
  domainFit: number;
  novelty: number;
};

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 3);
}

function directEvidenceScore(blob: string, profile?: QueryProfile): number {
  if (!profile) return 0.5;
  const text = blob.toLowerCase();
  const targets = profile.researchTarget ?? [];
  const phenomena = profile.phenomenon ?? [];
  const excluded = profile.excludedTargets ?? [];
  const targetHit = targets.some((target) =>
    target
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term.length > 2)
      .every((term) => text.includes(term)),
  );
  const phenomenonHit = phenomena.some((phenomenon) =>
    phenomenon
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term.length > 3)
      .some((term) => text.includes(term)),
  );
  const excludedHit = excluded.some((item) =>
    item
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term.length > 4)
      .every((term) => text.includes(term)),
  );
  if (excludedHit && !targetHit) return 0.05;
  if (targetHit && phenomenonHit) return 1;
  if (targetHit || phenomenonHit) return 0.55;
  return 0.2;
}

function overlap(left: string, right: string): number {
  const a = new Set(tokens(left));
  const b = tokens(right);
  if (a.size === 0 || b.length === 0) return 0;
  const hits = b.filter((term) => a.has(term)).length;
  return Math.min(1, hits / Math.min(8, a.size));
}

export function rankCandidates(
  candidates: ArxivCandidate[],
  query: string,
  gaps: SelectedCriterion[],
  evidence: EvidenceHit[],
  domain: string,
  profile?: QueryProfile,
): RankedCandidate[] {
  const gapText = gaps.map((gap) => `${gap.question} ${gap.evidence_requirements.join(" ")}`).join(" ");
  const seen = evidence.map((hit) => `${hit.title} ${hit.text.slice(0, 240)}`).join(" ");
  return candidates
    .map((candidate) => {
      const blob = `${candidate.title} ${candidate.abstract}`;
      const relevance = overlap(query, blob);
      const gapCoverage = gaps.length ? overlap(gapText, blob) : 0;
      const domainFit =
        !domain || domain === "general"
          ? 0.6
          : new RegExp(domain === "healthcare" ? "health|clinical|medical|patient" : domain, "i").test(blob)
            ? 1
            : 0.15;
      const novelty = 1 - overlap(seen, blob);
      const directEvidence = directEvidenceScore(blob, profile);
      const score =
        0.25 * relevance +
        0.2 * gapCoverage +
        0.15 * domainFit +
        0.1 * novelty +
        0.3 * directEvidence;
      return { ...candidate, score, relevance, gapCoverage, domainFit, novelty };
    })
    .sort((a, b) => b.score - a.score);
}
