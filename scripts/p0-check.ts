import "dotenv/config";
import { readFileSync } from "fs";
import { resolve } from "path";
import { needsClarification } from "../src/lib/research/clarification";
import { evidenceImproved, measureEvidence } from "../src/lib/research/evidence-gain";
import { analyzeQuery } from "../src/lib/research/query-analyzer";
import { generateSearchQueries } from "../src/lib/research/query-planner";
import {
  rationaleContradictsStatus,
  selectRubricsByRule,
} from "../src/lib/research/rubric-selector";
import type { EvidenceHit } from "../src/lib/kb/retrieve";
import { claimOverlaps } from "../src/lib/research/claim-lifecycle";
import { normalizeRejectedClaims, qualifyAnswer } from "../src/lib/research/response-verifier";
import type { EvidenceMatrix } from "../src/lib/research/types";

type Case = {
  id: string;
  question: string;
  expectClarification: boolean;
  expectDomains: string[];
  expectRequired: string[];
  forbidRequired: string[];
  expectIntent?: string;
  forbidIntent?: string;
  expectSearchCriteria?: string[];
  forbidSearchCriteria?: string[];
  expectTraceableAnswer?: boolean;
};

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

async function main() {
  const dataset = JSON.parse(
    readFileSync(resolve("evals/p0-regression.json"), "utf8"),
  ) as { cases: Case[] };

  for (const testCase of dataset.cases) {
    const profile = await analyzeQuery(testCase.question);
    if (testCase.expectIntent) {
      assert(
        profile.intent === testCase.expectIntent,
        `${testCase.id}: intent ${profile.intent}, expected ${testCase.expectIntent}`,
      );
    }
    if (testCase.forbidIntent) {
      assert(
        profile.intent !== testCase.forbidIntent,
        `${testCase.id}: intent ${profile.intent} is too broad for this question`,
      );
    }
    const clarify = needsClarification(testCase.question, profile);
    assert(
      clarify === testCase.expectClarification,
      `${testCase.id}: clarification ${clarify}, expected ${testCase.expectClarification}; profile=${JSON.stringify({
        intent: profile.intent,
        domain: profile.domain,
        domains: profile.domains,
        evaluator: profile.evaluator,
        objective: profile.evaluation_objective,
      })}`,
    );
    for (const domain of testCase.expectDomains) {
      assert(profile.domains.includes(domain), `${testCase.id}: missing domain ${domain}`);
    }
    if (clarify) continue;
    const selected = selectRubricsByRule(profile, testCase.question);
    for (const row of selected) {
      assert(
        !rationaleContradictsStatus(row.applicability, row.reason),
        `${testCase.id}: ${row.id} status ${row.applicability} contradicts "${row.reason}"`,
      );
    }
    const required = new Set(
      selected.filter((row) => row.applicability === "required").map((row) => row.id),
    );
    for (const id of testCase.expectRequired) {
      assert(required.has(id), `${testCase.id}: expected ${id} required`);
    }
    for (const id of testCase.forbidRequired) {
      assert(!required.has(id), `${testCase.id}: ${id} should not be required`);
    }
    if (testCase.expectSearchCriteria || testCase.forbidSearchCriteria) {
      const searches = generateSearchQueries(testCase.question, profile, selected);
      const searched = new Set(
        searches.map((row) => row.criterionId).filter((id): id is string => Boolean(id)),
      );
      for (const id of testCase.expectSearchCriteria ?? []) {
        assert(searched.has(id), `${testCase.id}: expected a search query for ${id}`);
      }
      for (const id of testCase.forbidSearchCriteria ?? []) {
        assert(!searched.has(id), `${testCase.id}: search decomposition should not include ${id}`);
      }
    }
  }

  const selector = JSON.parse(readFileSync(resolve("evals/selector-queries.json"), "utf8")) as {
    cases: Array<{ id: string; question: string; expectRequired: string[] }>;
  };
  for (const testCase of selector.cases) {
    const profile = await analyzeQuery(testCase.question);
    const selected = selectRubricsByRule(profile, testCase.question);
    const required = new Set(
      selected.filter((row) => row.applicability === "required").map((row) => row.id),
    );
    for (const id of testCase.expectRequired) {
      assert(
        required.has(id),
        `selector ${testCase.id}: expected ${id} required; intent=${profile.intent}; required=${[...required].join(",") || "none"}`,
      );
    }
  }

  const hallucination = "Is GPT-4 a reliable evaluator for detecting hallucinations in a RAG application?";
  const reliabilityProfile = {
    intent: "evaluator_reliability",
    target: "RAG_response",
    evaluator: "GPT-4",
    evaluation_objective: "reliability",
    domain: "RAG",
    domains: ["RAG"],
    task: "evaluation",
    requires_empirical_evidence: true,
  };
  const hallucinationRequired = new Set(
    selectRubricsByRule(reliabilityProfile, hallucination)
      .filter((row) => row.applicability === "required")
      .map((row) => row.id),
  );
  for (const id of ["EQ02", "EQ03", "EQ07", "EQ09", "EQ12"]) {
    assert(
      hallucinationRequired.has(id),
      `hallucination-judge with evaluator_reliability should still require ${id}`,
    );
  }

  const invented = await analyzeQuery("What should be the evals for aerospace?");
  invented.evaluation_objective = "choose aerospace evaluation criteria";
  invented.evaluator = "unspecified";
  assert(
    needsClarification("What should be the evals for aerospace?", invented),
    "aerospace clarification should ignore an objective the question never stated",
  );

  const before = measureEvidence(
    {
      rows: [
        {
          criterionId: "EQ02",
          question: "metrics",
          applicability: "required",
          status: "missing",
          evidence: [],
          notes: "",
          evidenceScope: "none",
          contextFit: "none",
          missingEvidence: null,
        },
      ],
    },
    [],
  );
  const partial: EvidenceMatrix = {
    rows: [
      {
        criterionId: "EQ02",
        question: "metrics",
        applicability: "required",
        status: "partial",
        evidence: [],
        notes: "",
        evidenceScope: "general",
        contextFit: "indirect",
        missingEvidence: null,
      },
    ],
  };
  assert(evidenceImproved(before, measureEvidence(partial, [])), "partial progress should count as gain");
  assert(
    !evidenceImproved(measureEvidence(partial, []), measureEvidence(partial, [])),
    "unchanged evidence should not count as gain",
  );

  const qualified = qualifyAnswer(
    "Unsupported claim about judge bias. G-Eval uses a rubric prompt [1].",
    {
      rows: [
        {
          criterionId: "EQ08",
          question: "consistency",
          applicability: "required",
          status: "partial",
          evidence: [],
          notes: "",
          evidenceScope: "general",
          contextFit: "indirect",
          missingEvidence: null,
        },
      ],
    },
    {
      evidenceSufficient: false,
      contradictionsRepresented: true,
      limitationsCommunicated: true,
      unsupportedClaims: [{ claim: "judge bias", reason: "No passage reports it.", passageIds: [] }],
      rubricCoverage: [],
      requiresRevision: true,
      notes: "unsupported",
    },
    [
      {
        chunkId: "c1",
        documentId: "d1",
        arxivId: "2303.16634",
        paperVersion: "v1",
        title: "G-Eval",
        sectionPath: null,
        chunkIndex: 0,
        text: "G-Eval uses a rubric prompt.",
        score: 1,
        primaryUrl: "https://arxiv.org/abs/2303.16634",
        citationKey: "geval",
        lexicalScore: 1,
        vectorScore: 1,
        year: 2023,
      },
    ],
  );
  assert(!qualified.includes("Unsupported claim about judge bias."), "qualified answer kept an uncited claim");
  assert(qualified.includes("G-Eval uses a rubric prompt [1]."), "qualified answer dropped a cited claim");
  assert(qualified.includes("EQ08"), "qualified answer omitted the unresolved gap");

  const [asText, asObject, ...empty] = normalizeRejectedClaims(
    ["A plain claim.", { sentence: "Another claim.", explanation: "Not in the passage.", passages: ["[1]", 9] }, {}, null],
    [{ chunkId: "c1", citationKey: "geval" } as EvidenceHit],
  );
  assert(asText.claim === "A plain claim." && asText.reason.length > 0, "a rejected claim given as text was lost");
  assert(
    asObject.claim === "Another claim." && asObject.reason === "Not in the passage." && asObject.passageIds.join() === "c1",
    "a rejected claim given as an object was not read",
  );
  assert(empty.length === 0, "an empty rejected claim was kept");
  const rejected = "Formatting alone caused the differences.";
  assert(!claimOverlaps("The metric fits the objective of the study [1].", "[object Object]"), "a word matched part of another");
  assert(claimOverlaps("Formatting alone caused the differences [2].", rejected), "a rejected sentence was not matched");
  assert(
    !claimOverlaps("The study does not show that formatting alone caused the differences.", rejected),
    "a sentence that denies the rejected claim was matched",
  );

  console.log(JSON.stringify({ ok: true, cases: dataset.cases.length }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
