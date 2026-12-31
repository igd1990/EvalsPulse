import type { EvidenceHit } from "@/lib/kb/retrieve";
import { MAX_ANSWER_PASSAGES, PASSAGE_CHARS } from "@/lib/kb/passage-limits";
import { classifyText, fitRank, isFinding, type PhenomenonFocus } from "@/lib/research/phenomenon";
import type { EvidenceMatrix } from "@/lib/research/types";
import type { QueryTracer } from "@/lib/research/tracer";

const MAX_FINDING_PASSAGES = 8;
const MAX_COMPANIONS = 3;
const MAX_LIVE = 6;

export function passageText(hit: EvidenceHit): string {
  return hit.text.slice(0, PASSAGE_CHARS);
}

/** Rates every passage that has no rating yet, so knowledge base and live passages can be compared. */
export async function classifyPassages(
  hits: EvidenceHit[],
  focus: PhenomenonFocus | null,
  tracer?: QueryTracer,
): Promise<EvidenceHit[]> {
  if (!focus) return hits;
  const t0 = Date.now();
  const rated = hits.map((hit) => {
    if (hit.phenomenonFit) return hit;
    const { fit, reason } = classifyText(hit, focus);
    return { ...hit, phenomenonFit: fit, phenomenonReason: reason, phenomenonCriteria: focus.criterionIds };
  });
  const count = (fit: string) => rated.filter((hit) => hit.phenomenonFit === fit).length;
  await tracer?.stage({
    stage: "evidence_phenomenon_classify",
    moduleName: "phenomenon",
    inputSummary: focus.label,
    decision: `${count("direct")} direct, ${count("broader")} broader, ${count("adjacent")} adjacent, ${count("unrelated")} unrelated`,
    output: {
      phenomenon: focus.id,
      label: focus.label,
      rubricIds: focus.criterionIds,
      passages: rated
        .filter((hit) => hit.phenomenonFit !== "unrelated")
        .sort((a, b) => fitRank(a.phenomenonFit) - fitRank(b.phenomenonFit))
        .slice(0, 20)
        .map((hit) => ({ id: hit.chunkId, key: hit.citationKey, phenomenonFit: hit.phenomenonFit, reason: hit.phenomenonReason })),
    },
    latencyMs: Date.now() - t0,
  });
  return rated;
}

/** Position of each passage within its own paper, which does not depend on how scores are scaled. */
function rankInPaper(hits: EvidenceHit[]): Map<string, number> {
  const seen = new Map<string, number>();
  const ranks = new Map<string, number>();
  for (const hit of [...hits].sort((a, b) => b.score - a.score)) {
    const rank = seen.get(hit.documentId) ?? 0;
    seen.set(hit.documentId, rank + 1);
    ranks.set(hit.chunkId, rank);
  }
  return ranks;
}

/** The one evidence set that sufficiency, synthesis and verification all read. */
export function selectAnswerPassages(hits: EvidenceHit[], matrix: EvidenceMatrix): EvidenceHit[] {
  const byId = new Map(hits.map((hit) => [hit.chunkId, hit]));
  const ranks = rankInPaper(hits);
  const live = (hit: EvidenceHit) => hit.chunkId.startsWith("live:");
  const chosen = new Map<string, EvidenceHit>();
  const add = (hit: EvidenceHit | undefined) => {
    if (hit && chosen.size < MAX_ANSWER_PASSAGES) chosen.set(hit.chunkId, hit);
  };

  const findings = hits
    .filter((hit) => isFinding(hit.phenomenonFit))
    .sort((a, b) => ranks.get(a.chunkId)! - ranks.get(b.chunkId)! || Number(live(b)) - Number(live(a)) || b.score - a.score);
  const direct = findings.filter((hit) => hit.phenomenonFit === "direct");
  const broader = findings.filter((hit) => hit.phenomenonFit === "broader");
  // Loosely worded direct matches must not push every broader result out.
  const kept = direct.slice(0, Math.max(MAX_FINDING_PASSAGES / 2, MAX_FINDING_PASSAGES - broader.length));
  const leading = [...kept, ...broader.slice(0, MAX_FINDING_PASSAGES - kept.length)];
  leading.forEach(add);

  const papers = new Set(leading.map((hit) => hit.documentId));
  hits
    .filter((hit) => papers.has(hit.documentId) && (hit.passageRole === "setup" || hit.passageRole === "limitation"))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_COMPANIONS)
    .forEach(add);

  const required = matrix.rows.filter((row) => row.applicability === "required");
  for (const row of required) add(byId.get(row.evidence[0]?.chunkId ?? ""));
  hits.filter(live).slice(0, MAX_LIVE).forEach(add);
  for (const depth of [1, 2]) {
    for (const row of required) add(byId.get(row.evidence[depth]?.chunkId ?? ""));
  }
  hits.forEach(add);
  return [...chosen.values()];
}

/** Passage numbers, as the model sees them, that are linked to each rubric question. */
export function passageNumbers(row: { evidence: Array<{ chunkId: string }> }, passages: EvidenceHit[]): number[] {
  const linked = new Set(row.evidence.map((item) => item.chunkId));
  return passages.flatMap((hit, index) => (linked.has(hit.chunkId) ? [index + 1] : []));
}
