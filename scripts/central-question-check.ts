import "dotenv/config";
import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import type { ArxivCandidate } from "../src/lib/kb/arxiv-search";
import { seedDistractors, stubResearchNetwork } from "./support/research-stub";

/**
 * Checks that the question itself is searched before supporting rubrics, that the main finding is
 * reported while another rubric is open, and that each stage is timed. Needs no key or network.
 */

const QUESTION = "What evidence demonstrates that LLM judges are sensitive to prompt formatting?";
const FINDING =
  "We find that LLM judges are highly sensitive to prompt templates: accuracy changed by 12 points when only the prompt template changed.";

const CANDIDATE: ArxivCandidate = {
  arxivId: "2400.00001",
  version: "v1",
  title: "Prompt templates and LLM judges",
  abstract: "We study LLM judges and prompt templates in a controlled comparison of prompt formatting.",
  authors: ["A. Author"],
  publishedAt: null,
  primaryUrl: "https://arxiv.org/abs/2400.00001",
  licenseUrl: null,
  sourcePermission: "unknown",
};

const EQ02_CASES: Array<{ question: string; expected: "required" | "supporting" }> = [
  { question: QUESTION, expected: "supporting" },
  { question: "Does answer order change LLM judge verdicts?", expected: "supporting" },
  { question: "Do LLM judges prefer longer responses regardless of quality?", expected: "supporting" },
  { question: "Which metrics show that LLM judges are sensitive to prompt formatting?", expected: "required" },
  { question: "What metrics should I use to evaluate a RAG system?", expected: "required" },
  { question: "How well does LLM judge agreement hold up when answer order changes?", expected: "required" },
];

const failures: string[] = [];
let passed = 0;

function check(name: string, ok: unknown, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [ok] ${name}`);
    return;
  }
  failures.push(name);
  console.log(`  [FAIL] ${name}${detail ? `: ${detail}` : ""}`);
}

async function checkMetricRubric() {
  const { analyzeQuery } = await import("../src/lib/research/query-analyzer");
  const { selectRubricsByRule } = await import("../src/lib/research/rubric-selector");
  const network = stubResearchNetwork({ candidate: CANDIDATE, html: "", reply: () => "{}" });
  try {
    for (const { question, expected } of EQ02_CASES) {
      const selected = selectRubricsByRule(await analyzeQuery(question), question);
      const actual = selected.find((row) => row.id === "EQ02")?.applicability;
      check(`EQ02 is ${expected}: ${question}`, actual === expected, String(actual));
    }
  } finally {
    network.restore();
  }
}

async function checkQuotedResult() {
  const { analyzeQuery } = await import("../src/lib/research/query-analyzer");
  const { phenomenonFocus, reportedResult } = await import("../src/lib/research/phenomenon");
  const question = "Does answer order change LLM judge verdicts?";
  const network = stubResearchNetwork({ candidate: CANDIDATE, html: "", reply: () => "{}" });
  try {
    const focus = phenomenonFocus(question, await analyzeQuery(question))!;
    const quote = (text: string) => reportedResult({ sectionPath: "Results", text }, focus);
    const promise = "We will show that position bias is less prominent in some cases in Section D.1 .";
    const result = "We found all of them exhibit strong position bias.";
    check("a sentence that only announces a result is not quoted", quote(promise) === null, String(quote(promise)));
    check("the sentence that reports the result is quoted", quote(`${promise} ${result}`) === result, String(quote(`${promise} ${result}`)));
  } finally {
    network.restore();
  }
}

type Scenario = {
  findingInKnowledgeBase: boolean;
  /** Tokens reported for each prompt or reply; a model call reports three of these. */
  tokensPerText: number;
  liveHtml?: string;
};

async function runScenario(scenario: Scenario) {
  const { prisma } = await import("../src/lib/db/prisma");
  const { answerResearchQuery } = await import("../src/lib/research/pipeline");
  const { loadTraceDetail } = await import("../src/lib/research/tracer");
  const { hashEmbed, LOCAL_EMBED_MODEL } = await import("../src/lib/kb/embed");
  await prisma.documentChunk.deleteMany();
  await prisma.researchDocument.deleteMany();
  if (!scenario.findingInKnowledgeBase) {
    await seedDistractors();
  } else {
    await prisma.researchDocument.create({
      data: {
        externalKey: "finding",
        title: "Prompt templates and LLM judges",
        primaryUrl: "https://example.org/finding",
        sourceKind: "other",
        contentLevel: "full_text",
        ingestStatus: "chunked",
        tagsJson: JSON.stringify(["seed"]),
        chunks: {
          create: {
            chunkIndex: 0,
            sectionPath: "Results",
            text: FINDING,
            contentHash: "finding",
            chunkerVersion: "test",
            embeddingJson: JSON.stringify(hashEmbed(FINDING)),
            embeddingModel: LOCAL_EMBED_MODEL,
          },
        },
      },
    });
  }

  const network = stubResearchNetwork({
    candidate: CANDIDATE,
    html: scenario.liveHtml ?? "",
    countTokens: () => scenario.tokensPerText,
    reply: (stage, user) => {
      if (stage === "analysis") return "{}";
      if (stage === "rubrics") return JSON.stringify({ criteria: [] });
      if (stage === "sufficiency") {
        const found = /sensitive to prompt templates|varying prompt templates/i.test(user);
        const rows = (JSON.parse(user) as { criteria: Array<{ id: string }> }).criteria;
        return JSON.stringify({
          criteria: rows.map(({ id }) => ({
            id,
            status: found && id === "EQ06" ? "supported" : "missing",
            contextFit: found && id === "EQ06" ? "direct" : "none",
            reason: "Judged from the passages.",
          })),
        });
      }
      if (stage === "verification") {
        return JSON.stringify({
          evidenceSufficient: true,
          contradictionsRepresented: true,
          limitationsCommunicated: true,
          unsupportedClaims: [],
          rubricCoverage: ["EQ06"],
          requiresRevision: false,
          notes: "",
        });
      }
      return stage === "synthesis" ? "The rubric is only partly covered." : "A short summary.";
    },
  });
  try {
    const result = await answerResearchQuery(QUESTION, { persist: true, liveArxiv: true });
    const trace = await loadTraceDetail(result.traceId!);
    const stages = trace!.stages;
    const output = (stage: string) => {
      const row = stages.find((item) => item.stage === stage);
      return row ? { decision: row.decision, detail: JSON.parse(row.outputJson).detail ?? JSON.parse(row.outputJson) } : null;
    };
    return { result, stages, supporting: output("supporting_search"), timing: output("stage_timing") };
  } finally {
    network.restore();
  }
}

async function checkFindingInKnowledgeBase() {
  const { result, stages, supporting, timing } = await runScenario({
    findingInKnowledgeBase: true,
    tokensPerText: 1500,
  });
  const order = stages
    .filter((row) => ["search_execute", "evidence_phenomenon_classify", "sufficiency_assess"].includes(row.stage))
    .map((row) => (row.stage === "search_execute" ? row.inputSummary.split(":")[0] : row.stage));
  const firstClassify = order.indexOf("evidence_phenomenon_classify");
  const ran = supporting!.detail.ran as string[];
  const central = order.slice(0, firstClassify);
  check("the original question is searched first, then the phenomenon", central[0] === "q-original" && central[1] === "q-phenomenon", central.join(", "));
  check("no supporting search runs before the passages are classified", !central.some((id) => ran.includes(id)), central.join(", "));
  check("supporting searches run once a finding is in hand", ran.length > 0 && order.indexOf(ran[0]) > firstClassify, order.join(", "));
  check("the search limit holds", supporting!.detail.queriesUsed <= supporting!.detail.maxSearchQueries);

  const main = result.answer.indexOf("Main finding:");
  const open = result.answer.indexOf("Still open, separate from the main finding:");
  check("the answer reports the main finding", main >= 0 && result.answer.includes("highly sensitive to prompt templates"), result.answer);
  check("the open rubric is listed separately, after it", open > main, result.answer);
  check(
    "the rubric for the effect itself is not listed as a secondary gap",
    (result.secondaryGaps?.length ?? 0) > 0 && !result.secondaryGaps!.includes("EQ06"),
    result.secondaryGaps?.join(", "),
  );

  const phases = timing!.detail.phases as Array<{ phase: string; ms: number }>;
  const names = phases.map((row) => row.phase);
  const expected = ["query_analysis", "rubric_selection", "central_search", "supporting_search", "evidence_check", "write_answer", "verify", "summarize"];
  check("each stage is timed", expected.every((name) => names.includes(name)), names.join(", "));
  const sum = phases.reduce((total, row) => total + row.ms, 0);
  check("the stage times add up to the total", Math.abs(sum - timing!.detail.totalMs) <= phases.length, `${sum} of ${timing!.detail.totalMs}`);
}

async function checkLimits(liveHtml: string) {
  const none = await runScenario({ findingInKnowledgeBase: false, tokensPerText: 100 });
  check(
    "supporting searches are skipped when no finding turns up",
    none.supporting!.detail.ran.length === 0 && /no direct or broader evidence/.test(none.supporting!.decision),
    none.supporting!.decision,
  );
  check("no main finding is claimed without one", !none.result.answer.includes("Main finding:"));

  // The finding is only in the live paper, so two evidence checks have been paid for by then.
  const within = await runScenario({ findingInKnowledgeBase: false, tokensPerText: 1500, liveHtml });
  check("supporting searches still run after two evidence checks of 4,500 tokens", within.supporting!.detail.ran.length > 0, within.supporting!.decision);
  const over = await runScenario({ findingInKnowledgeBase: false, tokensPerText: 2100, liveHtml });
  check(
    "supporting searches stop at the token limit, and the trace says so",
    over.supporting!.detail.ran.length === 0 && /the token budget was used up/.test(over.supporting!.decision),
    over.supporting!.decision,
  );
}

async function main() {
  // A throwaway database and trace log keep the stubbed runs out of the user's own.
  const dir = mkdtempSync(join(tmpdir(), "evalspulse-central-question-"));
  process.env.DATABASE_URL = `file:${join(dir, "check.db")}`;
  process.env.EVALSPULSE_TRACE_DIR = dir;
  process.env.OPENAI_API_KEY = "stub-key-for-central-question-check";
  delete process.env.OPENAI_BASE_URL;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "pipe", shell: process.platform === "win32" });
  const fixture = JSON.parse(readFileSync(resolve("evals/paper-evidence.json"), "utf8")).papers.synthetic.fixture as string;

  try {
    await checkMetricRubric();
    await checkQuotedResult();
    await checkFindingInKnowledgeBase();
    await checkLimits(readFileSync(resolve(fixture), "utf8"));
  } finally {
    const { prisma } = await import("../src/lib/db/prisma");
    await prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(`${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
