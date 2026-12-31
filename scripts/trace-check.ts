import "dotenv/config";
import { resolveFollowUp } from "../src/lib/chat/session";
import { analyzeQuery } from "../src/lib/research/query-analyzer";
import {
  rationaleContradictsStatus,
  selectRubricsByRule,
} from "../src/lib/research/rubric-selector";
import { qualifyAnswer } from "../src/lib/research/response-verifier";
import {
  applyVerification,
  escapedClaims,
  extractClaimRecords,
  finalizeClaims,
  stripRejectedClaims,
} from "../src/lib/research/claim-lifecycle";
import { answerResearchQuery } from "../src/lib/research/pipeline";
import { loadTraceDetail } from "../src/lib/research/tracer";
import { getLlmConfig } from "../src/lib/llm/openai";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

async function main() {
  const formatting = "What evidence demonstrates that LLM judges are sensitive to prompt formatting?";
  const healthcare = "what should be the basic evals for healthcare?";
  const standalone = resolveFollowUp(
    formatting,
    [
      { role: "user", content: healthcare },
      { role: "assistant", content: "I need a clearer evaluation target before searching." },
    ],
    { answeringClarification: true },
  );
  assert(standalone.rewrittenQuery === formatting, "formatting question was rewritten with unrelated history");
  assert(standalone.contextDependency === false, "formatting question was treated as context-dependent");

  const followUp = resolveFollowUp("what about the metrics?", [
    { role: "user", content: "What is G-Eval?" },
  ]);
  assert(
    followUp.rewrittenQuery.includes("What is G-Eval?") && followUp.rewrittenQuery.includes("what about the metrics?"),
    "short follow-up did not keep the previous question",
  );

  const profile = await analyzeQuery(formatting);
  const selected = selectRubricsByRule(profile, formatting);
  assert(
    selected.some((row) => row.id === "EQ06" && row.applicability === "required"),
    "formatting question did not require EQ06",
  );
  for (const row of selected) {
    assert(
      !rationaleContradictsStatus(row.applicability, row.reason),
      `${row.id} status ${row.applicability} contradicts "${row.reason}"`,
    );
  }

  const hits = [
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
  ];
  const draft = "The best evaluator achieved 82.8% accuracy [1]. G-Eval uses a rubric prompt [1].";
  const verification = {
    evidenceSufficient: false,
    contradictionsRepresented: true,
    limitationsCommunicated: true,
    unsupportedClaims: [
      { claim: "The best evaluator achieved 82.8% accuracy.", reason: "No passage reports this number.", passageIds: ["c1"] },
    ],
    rubricCoverage: [],
    requiresRevision: true,
    notes: "unsupported",
  };
  const qualified = qualifyAnswer(
    draft,
    { rows: [] },
    verification,
    hits,
  );
  assert(!qualified.includes("82.8%"), "qualified answer kept a rejected numerical claim");
  assert(!qualified.includes("The best evaluator achieved 82.8% accuracy."), "qualified answer echoed the rejected claim");
  assert(qualified.includes("G-Eval uses a rubric prompt [1]."), "qualified answer dropped a supported cited claim");

  let claims = applyVerification(extractClaimRecords(draft, [{
    key: "geval",
    title: "G-Eval",
    arxivId: "2303.16634",
    url: "https://arxiv.org/abs/2303.16634",
    sectionPath: null,
    chunkIndex: 0,
    score: 1,
    excerpt: "G-Eval uses a rubric prompt.",
  }]), verification);
  const cleaned = stripRejectedClaims(qualified.includes("82.8%") ? draft : qualified, claims);
  claims = finalizeClaims(claims, cleaned);
  assert(escapedClaims(claims).length === 0, "unsupported claim escaped finalization");

  const savedKey = process.env.OPENAI_API_KEY;
  const retrievalQuestion =
    "What evidence demonstrates that LLM judges are sensitive to prompt formatting?";
  delete process.env.OPENAI_API_KEY;
  try {
    const retrievalOnly = await answerResearchQuery(retrievalQuestion, {
      persist: false,
      liveArxiv: false,
      pipeline: "B",
    });
    assert(retrievalOnly.mode === "retrieval_only" && !retrievalOnly.model, "expected retrieval-only without model");
    assert(retrievalOnly.summary === "", "retrieval-only without model should have an empty summary");
  } finally {
    if (savedKey) process.env.OPENAI_API_KEY = savedKey;
    else delete process.env.OPENAI_API_KEY;
  }

  const first = await answerResearchQuery(healthcare, {
    persist: true,
    liveArxiv: false,
  });
  assert(first.mode === "needs_clarification", "healthcare question should need clarification");
  assert(first.summary === "", "clarification turn should have an empty summary");

  const result = await answerResearchQuery(formatting, {
    persist: true,
    liveArxiv: false,
    sessionId: first.sessionId,
  });
  assert(result.retrievalQuery === formatting, `pipeline rewrote the formatting question to: ${result.retrievalQuery}`);
  assert(result.traceId, "pipeline did not persist a trace");
  const trace = await loadTraceDetail(result.traceId!);
  const stages = new Set(trace?.stages.map((stage) => stage.stage) ?? []);
  for (const stage of ["follow_up_resolution", "query_planning", "evidence_diff", "llm_context", "claim_lifecycle"]) {
    assert(stages.has(stage), `trace missing stage ${stage}`);
  }

  if (getLlmConfig()) {
    assert(
      typeof result.summary === "string" && result.summary.length > 0,
      "model-backed answer should include a non-empty summary",
    );
    assert(result.answer.length > 0, "detailed answer should still be returned when summary is present");
  } else {
    assert(result.summary === "", "without OPENAI_API_KEY the summary should be empty");
  }

  console.log(
    JSON.stringify(
      { ok: true, mode: result.mode, summaryLength: result.summary.length, traceId: result.traceId },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
