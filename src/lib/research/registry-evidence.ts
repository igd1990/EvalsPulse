import { retrieveEvidence } from "@/lib/kb/retrieve";
import { getRubric, loadRegistry } from "@/lib/research/registry";
import { mapsForCriterion } from "@/lib/research/paper-maps";

export type CriterionEvidenceResult = {
  criterionId: string;
  question: string;
  status: "evidence" | "gap";
  maps: Array<{
    arxivId: string;
    section: string | null;
    evidenceType: string;
    finding: string;
    reviewStatus: string;
  }>;
  retrieved: Array<{
    citationKey: string;
    arxivId: string | null;
    sectionPath: string | null;
    title: string;
    excerpt: string;
  }>;
};

export async function evidenceForCriterion(
  criterionId: string,
): Promise<CriterionEvidenceResult> {
  const rubric = getRubric(criterionId);
  const maps = await mapsForCriterion(criterionId);
  const usableMaps = maps.filter((row) => row.evidenceType !== "not_addressed");
  const query = [rubric.question, ...rubric.evidence_requirements].join(" ");
  const hits = await retrieveEvidence(query, { limit: 8, mode: "hybrid" });
  const needles = rubric.evidence_requirements.map((req) =>
    req.toLowerCase().replace(/_/g, " "),
  );
  const retrieved = hits
    .filter((hit) => {
      const hay = `${hit.title} ${hit.text}`.toLowerCase();
      return needles.some((needle) => hay.includes(needle));
    })
    .slice(0, 6)
    .map((hit) => ({
      citationKey: hit.citationKey,
      arxivId: hit.arxivId,
      sectionPath: hit.sectionPath,
      title: hit.title,
      excerpt: hit.text.slice(0, 280),
    }));
  const hasEvidence = usableMaps.length > 0 || retrieved.length > 0;
  return {
    criterionId,
    question: rubric.question,
    status: hasEvidence ? "evidence" : "gap",
    maps: maps.map((row) => ({
      arxivId: row.arxivId,
      section: row.section,
      evidenceType: row.evidenceType,
      finding: row.finding,
      reviewStatus: row.reviewStatus,
    })),
    retrieved,
  };
}

export async function evidenceForAllCriteria(): Promise<CriterionEvidenceResult[]> {
  const out: CriterionEvidenceResult[] = [];
  for (const rubric of loadRegistry()) {
    out.push(await evidenceForCriterion(rubric.id));
  }
  return out;
}
