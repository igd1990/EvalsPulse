import "dotenv/config";
import type { EvidenceHit } from "../src/lib/kb/retrieve";
import { assessEvidence } from "../src/lib/research/evidence-matrix";
import { applySufficiency, queryDomain } from "../src/lib/research/evidence-sufficiency";
import { identifyRequiredEvidenceGaps } from "../src/lib/research/evidence-matrix";
import type { EvidenceRecord, QueryProfile, SelectedCriterion } from "../src/lib/research/types";

function criterion(id: string, question: string): SelectedCriterion {
  return {
    id,
    applicability: "required",
    reason: "regression",
    question,
    evidence_requirements: ["evaluation", "evidence"],
  };
}

function record(criterionId: string, title: string, excerpt: string): EvidenceRecord {
  return {
    criterionId,
    chunkId: `${criterionId}-${title}`,
    citationKey: title,
    arxivId: "2303.16634",
    paperVersion: "v1",
    sectionPath: "abstract",
    pageStart: null,
    title,
    excerpt,
    score: 1,
    matchedRequirements: ["evaluation", "evidence"],
  };
}

const profile = (domain: string): QueryProfile => ({
  intent: "evaluation_design",
  target: "software",
  evaluator: "unspecified",
  evaluation_objective: "evaluation design",
  domain,
  domains: domain === "general" ? [] : [domain],
  task: "evaluation",
  requires_empirical_evidence: true,
});

function hitsFor(records: EvidenceRecord[]): EvidenceHit[] {
  return records.map((row) => ({
    chunkId: row.chunkId,
    documentId: row.chunkId,
    chunkIndex: 0,
    sectionPath: null,
    text: row.excerpt,
    score: row.score,
    lexicalScore: row.score,
    vectorScore: 0,
    title: row.title,
    arxivId: null,
    primaryUrl: "",
    year: null,
    paperVersion: null,
    citationKey: row.citationKey,
  }));
}

async function main() {
  const selected = [
    criterion("EQ09", "Does the response discuss how ground truth is defined and how labels were obtained?"),
    criterion("EQ12", "Does the response discuss whether evaluator performance transfers across domains, models, or tasks?"),
  ];
  const generalEvidence = [
    record("EQ09", "G-Eval", "Human annotation protocols and label sources for summarization evaluation."),
    record("EQ09", "ResearchQA", "Annotators provided preference labels for scholarly question answering."),
    record("EQ12", "ARES", "Judge performance can differ across RAG domains and tasks."),
    record("EQ12", "HELM", "Evaluation results may not transfer across scenarios."),
  ];

  const healthcareQuery =
    "if I have to evaluate evals for a healthcare software what should I know?";
  const healthcareMatrix = await applySufficiency({
    query: healthcareQuery,
    profile: profile(queryDomain(healthcareQuery, profile("general"))),
    selected,
    matrix: assessEvidence(selected, generalEvidence),
    hits: hitsFor(generalEvidence),
  });
  const healthcareGaps = identifyRequiredEvidenceGaps(selected, healthcareMatrix);
  const healthcareSupported = healthcareMatrix.rows.every((row) => row.status === "supported");
  if (healthcareSupported || healthcareGaps.length === 0) {
    throw new Error(
      `Healthcare case stayed supported: ${healthcareMatrix.rows
        .map((row) => `${row.criterionId}:${row.status}`)
        .join(", ")}`,
    );
  }

  const geQuery = "What is G-Eval?";
  const geEvidence = [
    record("EQ09", "G-Eval: NLG Evaluation using GPT-4", "G-Eval is a framework that uses an LLM to evaluate generated text."),
    record("EQ09", "G-Eval method", "The evaluator prompt defines the evaluation task and criteria."),
    record("EQ12", "G-Eval: NLG Evaluation using GPT-4", "G-Eval evaluates summaries and dialogue responses."),
    record("EQ12", "G-Eval results", "G-Eval reports agreement with human judgments on summarization."),
  ];
  const geSelected = [
    criterion("EQ09", "Does the response discuss how ground truth is defined and how labels were obtained?"),
  ];
  const geMatrix = await applySufficiency({
    query: geQuery,
    profile: profile("general"),
    selected: geSelected,
    matrix: assessEvidence(geSelected, geEvidence.filter((row) => row.criterionId === "EQ09")),
    hits: hitsFor(geEvidence),
  });
  if (geMatrix.rows[0]?.status !== "supported") {
    throw new Error(`G-Eval control was not supported: ${geMatrix.rows[0]?.status}`);
  }

  console.log(
    JSON.stringify(
      {
        healthcare: healthcareMatrix.rows.map((row) => ({
          id: row.criterionId,
          status: row.status,
          contextFit: row.contextFit,
          missingEvidence: row.missingEvidence,
        })),
        healthcareGaps: healthcareGaps.map((gap) => gap.id),
        gEval: geMatrix.rows[0]?.status,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
