import type { ChatCitation } from "@/lib/kb/citations";
import type { RejectedClaim, VerificationResult } from "@/lib/research/types";

export type ClaimVerdict = "supported" | "unsupported" | "unverified";

export type ClaimRecord = {
  claim_id: string;
  claim: string;
  evidence_refs: string[];
  verification: { verdict: ClaimVerdict; reason: string; rejected?: RejectedClaim };
  revision_action: "keep" | "rewrite" | "remove" | "none";
  finalization_action: "kept" | "excluded" | "pending";
  present_in_final_answer: boolean;
};

export function splitAnswerSentences(answer: string): string[] {
  return answer
    .split(/(?<=[^\d][.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function sentences(answer: string): string[] {
  return splitAnswerSentences(answer);
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, " ")
    .replace(/[^a-z0-9%.\s]/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NEGATION = /\b(?:not|no|never|cannot|without|neither|nor)\b|n['’]t\b/i;

/** Whether a sentence makes the claim. A sentence that denies the claim does not. */
export function claimOverlaps(sentence: string, claim: string): boolean {
  const left = normalize(sentence);
  const right = normalize(claim);
  if (!left || !right) return false;
  if (NEGATION.test(sentence) !== NEGATION.test(claim)) return false;
  if (` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `)) return true;
  const tokens = [...new Set(right.split(" ").filter((token) => token.length > 3 || /\d/.test(token)))];
  if (tokens.length === 0) return false;
  const words = new Set(left.split(" "));
  const shared = tokens.filter((token) => words.has(token)).length;
  return shared >= Math.max(Math.min(3, tokens.length), Math.ceil(tokens.length * 0.6));
}

export function extractClaimRecords(answer: string, citations: ChatCitation[]): ClaimRecord[] {
  return sentences(answer).map((claim, index) => {
    const refs = [...claim.matchAll(/\[(\d+)\]/g)]
      .map((match) => citations[Number(match[1]) - 1]?.key)
      .filter((key): key is string => Boolean(key));
    return {
      claim_id: `CLM_${String(index + 1).padStart(3, "0")}`,
      claim,
      evidence_refs: refs,
      verification: { verdict: "unverified", reason: "Not yet checked." },
      revision_action: "none",
      finalization_action: "pending",
      present_in_final_answer: false,
    };
  });
}

export function applyVerification(claims: ClaimRecord[], verification: VerificationResult): ClaimRecord[] {
  return claims.map((claim) => {
    const rejected = verification.unsupportedClaims.find((item) => claimOverlaps(claim.claim, item.claim));
    if (rejected) {
      return {
        ...claim,
        verification: { verdict: "unsupported", reason: rejected.reason, rejected },
        revision_action: "remove",
      };
    }
    if (claim.evidence_refs.length === 0 && /\d/.test(claim.claim)) {
      return {
        ...claim,
        verification: {
          verdict: "unsupported",
          reason: "Numerical claim has no cited passage.",
        },
        revision_action: "remove",
      };
    }
    return {
      ...claim,
      verification: {
        verdict: claim.evidence_refs.length ? "supported" : "unverified",
        reason: claim.evidence_refs.length
          ? "The sentence cites a retrieved passage."
          : "The sentence has no citation marker.",
      },
    };
  });
}

export function markRevision(before: ClaimRecord[], revisedAnswer: string): ClaimRecord[] {
  return before.map((claim) => ({
    ...claim,
    revision_action: revisedAnswer.includes(claim.claim) ? "keep" : "remove",
  }));
}

export function finalizeClaims(claims: ClaimRecord[], finalAnswer: string): ClaimRecord[] {
  const final = sentences(finalAnswer);
  return claims.map((claim) => {
    const present = finalAnswer.includes(claim.claim) || final.some((sentence) => claimOverlaps(sentence, claim.claim));
    const rejected = claim.verification.verdict === "unsupported";
    return {
      ...claim,
      finalization_action: rejected || !present ? "excluded" : "kept",
      present_in_final_answer: present,
    };
  });
}

export function escapedClaims(claims: ClaimRecord[]): ClaimRecord[] {
  return claims.filter(
    (claim) => claim.verification.verdict === "unsupported" && claim.present_in_final_answer,
  );
}

export function stripRejectedClaims(answer: string, claims: ClaimRecord[]): string {
  const rejected = claims.filter((claim) => claim.verification.verdict === "unsupported");
  if (rejected.length === 0) return answer;
  const makesRejectedClaim = (sentence: string) =>
    rejected.some(
      (claim) =>
        claimOverlaps(sentence, claim.claim) || claimOverlaps(sentence, claim.verification.rejected?.claim ?? ""),
    );
  return answer
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => ({ line, kept: sentences(line).filter((sentence) => !makesRejectedClaim(sentence)).join(" ") }))
        .filter(({ line, kept }) => kept || !line.trim())
        .map(({ kept }) => kept)
        .join("\n"),
    )
    .filter((paragraph) => paragraph.trim())
    .join("\n\n");
}
