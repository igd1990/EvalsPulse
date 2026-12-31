import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { EvidenceRecord, SelectedCriterion } from "@/lib/research/types";
import { isFinding } from "@/lib/research/phenomenon";
import type { QueryTracer } from "@/lib/research/tracer";

function requirementHits(text: string, requirements: string[]): string[] {
  const hay = text.toLowerCase().replace(/_/g, " ");
  return requirements.filter((req) => {
    const needle = req.toLowerCase().replace(/_/g, " ");
    return hay.includes(needle) || needle.split(" ").every((part) => part.length < 3 || hay.includes(part));
  });
}

export function extractEvidence(
  documents: EvidenceHit[],
  selected: SelectedCriterion[],
  tracer?: QueryTracer,
): EvidenceRecord[] {
  const t0 = Date.now();
  const active = selected.filter((row) => row.applicability !== "not_applicable");
  const records: EvidenceRecord[] = [];
  for (const hit of documents) {
    for (const criterion of active) {
      const hay = `${hit.title} ${hit.text}`.toLowerCase();
      const matched = requirementHits(hay, criterion.evidence_requirements);
      const questionTerms = criterion.question
        .toLowerCase()
        .split(/\W+/)
        .filter((term) => term.length > 5);
      const termHits = questionTerms.filter((term) => hay.includes(term)).length;
      const testsPhenomenon = isFinding(hit.phenomenonFit) && hit.phenomenonCriteria?.includes(criterion.id);
      if (!testsPhenomenon && matched.length === 0 && termHits < 2) continue;
      records.push({
        criterionId: criterion.id,
        chunkId: hit.chunkId,
        citationKey: hit.citationKey,
        arxivId: hit.arxivId,
        paperVersion: hit.paperVersion ?? null,
        sectionPath: hit.sectionPath,
        pageStart: null,
        title: hit.title,
        excerpt: hit.text.slice(0, 500),
        score: hit.score,
        matchedRequirements: matched,
        ...(hit.phenomenonFit ? { phenomenonFit: hit.phenomenonFit } : {}),
      });
    }
  }
  void tracer?.stage({
    stage: "evidence_extraction",
    moduleName: "evidenceExtractor",
    inputSummary: `${documents.length} documents`,
    decision: `${records.length} criterion-linked evidence records`,
    output: { count: records.length },
    latencyMs: Date.now() - t0,
  });
  return records;
}

export function mergeAndDeduplicate(
  existing: EvidenceRecord[],
  incoming: EvidenceRecord[],
): EvidenceRecord[] {
  const map = new Map<string, EvidenceRecord>();
  for (const row of [...existing, ...incoming]) {
    const key = `${row.criterionId}:${row.chunkId}`;
    const prev = map.get(key);
    if (!prev || row.score >= prev.score) map.set(key, row);
  }
  return [...map.values()];
}
