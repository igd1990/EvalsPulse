import "dotenv/config";
import { readFileSync } from "fs";
import { resolve } from "path";
import { needsClarification } from "../src/lib/research/clarification";
import { analyzeQuery } from "../src/lib/research/query-analyzer";
import { generateSearchQueries } from "../src/lib/research/query-planner";
import { rankCandidates } from "../src/lib/research/paper-ranker";
import { selectRubricsByRule } from "../src/lib/research/rubric-selector";
import { answerResearchQuery } from "../src/lib/research/pipeline";
import { getLlmConfig } from "../src/lib/llm/openai";
import type { ArxivCandidate } from "../src/lib/kb/arxiv-search";
import type { QueryProfile } from "../src/lib/research/types";

type Case = {
  id: string;
  question: string;
  expectClarification?: boolean;
  expectIntent?: string;
  forbidIntent?: string;
  expectObjective?: string;
  expectDomains?: string[];
  expectResearchTarget?: string[];
  expectApplicationType?: string[];
  expectPhenomenon?: string[];
  forbidPhenomena?: string[];
  expectIndependentVariables?: string[];
  expectDependentVariables?: string[];
  expectControlVariables?: string[];
  expectEvidenceTypes?: string[];
  expectRelatedPhenomena?: string[];
  expectExcludedTargets?: string[];
  expectMissingInformation?: string[];
  expectEmpirical?: boolean;
  expectRequired?: string[];
  forbidRequired?: string[];
  forbidPrimarySearchCriteria?: string[];
  expectPrimarySearchIncludes?: string[];
  forbidPrimarySearchIncludes?: string[];
  expectSearchExecution?: boolean;
};

const SYNONYMS: Record<string, string[]> = {
  "g-eval": ["g-eval", "geval"],
  "llm judge": ["llm judge", "llm judges", "llm evaluator", "llm-as-a-judge"],
  "embedding model": ["embedding model", "embedding models"],
  "rag application": ["rag application", "rag"],
  "rag answer": ["rag answer", "rag"],
  "long-context language model": ["long-context language model", "long context", "long-context"],
  "prompt formatting sensitivity": ["prompt formatting sensitivity", "prompt formatting", "formatting sensitivity"],
  "instruction formatting sensitivity": ["instruction formatting sensitivity", "instruction formatting"],
  "structural prompt formatting sensitivity": ["structural prompt formatting sensitivity", "json versus markdown"],
  repeatability: ["repeatability", "consistency", "repeated"],
  "position bias": ["position bias", "order sensitivity"],
  "context position sensitivity": ["context position sensitivity", "long-context position"],
  "evaluation metric suitability": ["evaluation metric suitability", "metric"],
  "cross-domain transferability": ["cross-domain transferability", "transfer"],
  "evaluation validity": ["evaluation validity", "validity"],
  "selective evaluation": ["selective evaluation", "selective"],
  "human escalation": ["human escalation", "human"],
  "judge prompt formatting": ["judge prompt formatting", "prompt formatting"],
  "instruction formatting": ["instruction formatting"],
  "candidate response order": ["candidate response order", "answer order", "order of two answers"],
  "repeated evaluation runs": ["repeated evaluation runs", "repeated judgments"],
  "position of relevant evidence": ["position of relevant evidence", "long-context position"],
  "judge verdict": ["judge verdict", "verdict"],
  "evaluation score": ["evaluation score", "score"],
  "judgment consistency": ["judgment consistency", "consistency"],
  "score variance": ["score variance", "variance"],
  "evidence utilization": ["evidence utilization", "miss relevant evidence"],
  "embedding model performance": ["embedding model performance", "embedding"],
  "judge scores": ["judge scores", "scores"],
  "evaluator performance": ["evaluator performance", "performance"],
  "application domain": ["application domain", "domain"],
  "evaluation instructions": ["evaluation instructions"],
  "json versus markdown formatting": ["json versus markdown formatting", "json versus markdown"],
};

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function matchesConcept(actual: string[], expected: string): boolean {
  const needles = SYNONYMS[normalize(expected)] ?? [normalize(expected)];
  return actual.some((item) => {
    const hay = normalize(item);
    return needles.some((needle) => hay.includes(needle) || needle.includes(hay));
  });
}

function assertConcepts(id: string, field: string, actual: string[] | undefined, expected: string[] | undefined) {
  if (!expected) return;
  const values = actual ?? [];
  if (expected.length === 0) {
    assert(values.length === 0, `${id}: expected no ${field}`);
    return;
  }
  for (const item of expected) {
    assert(matchesConcept(values, item), `${id}: ${field} missing ${item}; got ${values.join(", ") || "none"}`);
  }
}

function fixtureCandidate(row: { arxivId: string; title: string; abstract: string }): ArxivCandidate {
  return {
    arxivId: row.arxivId,
    title: row.title,
    abstract: row.abstract,
    authors: [],
    publishedAt: null,
    version: "v1",
    primaryUrl: `https://arxiv.org/abs/${row.arxivId}`,
    licenseUrl: null,
    sourcePermission: "open",
  };
}

async function main() {
  const dataset = JSON.parse(readFileSync(resolve("evals/query-decomposition.json"), "utf8")) as {
    cases: Case[];
  };

  for (const testCase of dataset.cases) {
    const profile = await analyzeQuery(testCase.question);
    if (testCase.expectIntent) {
      assert(profile.intent === testCase.expectIntent, `${testCase.id}: intent ${profile.intent}`);
    }
    if (testCase.forbidIntent) {
      assert(profile.intent !== testCase.forbidIntent, `${testCase.id}: intent ${profile.intent} is too broad`);
    }
    if (testCase.expectObjective) {
      assert(
        profile.evaluation_objective === testCase.expectObjective,
        `${testCase.id}: objective ${profile.evaluation_objective}`,
      );
    }
    if (testCase.expectEmpirical !== undefined) {
      assert(
        profile.requires_empirical_evidence === testCase.expectEmpirical,
        `${testCase.id}: empirical flag ${profile.requires_empirical_evidence}`,
      );
    }
    for (const domain of testCase.expectDomains ?? []) {
      assert(profile.domains.includes(domain), `${testCase.id}: missing domain ${domain}`);
    }
    assertConcepts(testCase.id, "researchTarget", profile.researchTarget, testCase.expectResearchTarget);
    assertConcepts(testCase.id, "applicationType", profile.applicationType, testCase.expectApplicationType);
    assertConcepts(testCase.id, "phenomenon", profile.phenomenon, testCase.expectPhenomenon);
    for (const banned of testCase.forbidPhenomena ?? []) {
      assert(!matchesConcept(profile.phenomenon ?? [], banned), `${testCase.id}: phenomenon should not be ${banned}`);
    }
    assertConcepts(testCase.id, "independentVariables", profile.independentVariables, testCase.expectIndependentVariables);
    assertConcepts(testCase.id, "dependentVariables", profile.dependentVariables, testCase.expectDependentVariables);
    assertConcepts(testCase.id, "controlVariables", profile.controlVariables, testCase.expectControlVariables);
    assertConcepts(testCase.id, "expectedEvidenceTypes", profile.expectedEvidenceTypes, testCase.expectEvidenceTypes);
    assertConcepts(testCase.id, "relatedPhenomena", profile.relatedPhenomena, testCase.expectRelatedPhenomena);
    assertConcepts(testCase.id, "excludedTargets", profile.excludedTargets, testCase.expectExcludedTargets);
    assertConcepts(testCase.id, "missingInformation", profile.missingInformation, testCase.expectMissingInformation);

    if (testCase.expectClarification !== undefined) {
      const clarify = needsClarification(testCase.question, profile);
      assert(clarify === testCase.expectClarification, `${testCase.id}: clarification ${clarify}`);
      if (clarify || testCase.expectSearchExecution === false) continue;
    }

    const selected = selectRubricsByRule(profile, testCase.question);
    const required = new Set(selected.filter((row) => row.applicability === "required").map((row) => row.id));
    for (const rubricId of testCase.expectRequired ?? []) {
      assert(required.has(rubricId), `${testCase.id}: expected ${rubricId} required`);
    }
    for (const rubricId of testCase.forbidRequired ?? []) {
      assert(!required.has(rubricId), `${testCase.id}: ${rubricId} should not be required`);
    }

    const searches = generateSearchQueries(testCase.question, profile, selected);
    const primary = searches.find((row) => row.kind === "original")?.text.toLowerCase() ?? "";
    for (const phrase of testCase.expectPrimarySearchIncludes ?? []) {
      assert(primary.includes(phrase.toLowerCase()), `${testCase.id}: primary search missing ${phrase}`);
    }
    for (const phrase of testCase.forbidPrimarySearchIncludes ?? []) {
      assert(!primary.includes(phrase.toLowerCase()), `${testCase.id}: primary search should not include ${phrase}`);
    }
    const searched = new Set(searches.map((row) => row.criterionId).filter(Boolean));
    for (const rubricId of testCase.forbidPrimarySearchCriteria ?? []) {
      assert(!searched.has(rubricId), `${testCase.id}: search decomposition should not include ${rubricId}`);
    }
  }

  const rerank = JSON.parse(readFileSync(resolve("evals/paper-rerank.json"), "utf8")) as {
    cases: Array<{
      id: string;
      question: string;
      expectDirectId: string;
      candidates: Array<{ arxivId: string; title: string; abstract: string }>;
    }>;
  };
  for (const testCase of rerank.cases) {
    const profile = await analyzeQuery(testCase.question);
    const ranked = rankCandidates(
      testCase.candidates.map(fixtureCandidate),
      testCase.question,
      [],
      [],
      "general",
      profile,
    );
    assert(
      ranked[0]?.arxivId === testCase.expectDirectId,
      `${testCase.id}: top paper ${ranked[0]?.arxivId}, expected ${testCase.expectDirectId}`,
    );
  }

  const formatting = "Are LLM judges sensitive to prompt formatting?";
  const answer = await answerResearchQuery(formatting, { persist: false, liveArxiv: false });
  if (!getLlmConfig()) {
    assert(answer.mode === "retrieval_only", `${formatting}: expected retrieval-only, got ${answer.mode}`);
    for (const question of [
      "What is G-Eval?",
      "Does swapping the order of two answers change an LLM judge verdict?",
    ]) {
      const keyless = await answerResearchQuery(question, { persist: false, liveArxiv: false });
      assert(keyless.mode === "retrieval_only", `${question}: expected retrieval-only, got ${keyless.mode}`);
    }
  } else {
    const text = answer.answer.toLowerCase();
    const mentionsPhenomenon = /prompt formatting|formatting/.test(text);
    const marksGap = /missing|unresolved|did not establish|insufficient/.test(text);
    assert(mentionsPhenomenon || marksGap, "formatting answer omitted the direct phenomenon and any unresolved gap");
    assert(
      !(/embedding model/.test(text) && /therefore|shows that|demonstrates that/.test(text)),
      "formatting answer treated embedding sensitivity as the direct result",
    );
  }

  const contrast = await Promise.all(
    [
      "Are LLM judges sensitive to prompt formatting?",
      "How sensitive are embedding models to changes in instruction formatting?",
      "Does swapping the order of two answers change an LLM judge verdict?",
    ].map(async (question) => {
      const profile: QueryProfile = await analyzeQuery(question);
      return {
        question,
        target: profile.researchTarget,
        phenomenon: profile.phenomenon,
        intervention: profile.independentVariables,
      };
    }),
  );
  assert(
    JSON.stringify(contrast[0]?.target) !== JSON.stringify(contrast[1]?.target),
    "judge and embedding formatting questions share a research target",
  );
  assert(
    JSON.stringify(contrast[0]?.intervention) !== JSON.stringify(contrast[2]?.intervention),
    "formatting and answer-order questions share an intervention",
  );

  console.log(JSON.stringify({ ok: true, cases: dataset.cases.length, rerank: rerank.cases.length }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
