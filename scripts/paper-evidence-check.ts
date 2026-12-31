import "dotenv/config";
import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import type { ArxivCandidate } from "../src/lib/kb/arxiv-search";
import type { ArxivPaperPayload } from "../src/lib/kb/arxiv-fetch";
import type { EvidenceHit } from "../src/lib/kb/retrieve";

/**
 * Follows one paper from its HTML to the prompts the models would see. Paper discovery is
 * skipped: arXiv and OpenAI are answered by a stub, so the check needs no key and costs nothing.
 * The stub writes the answer, so a pass says nothing about how well a real model writes.
 */

type PaperName = "synthetic" | "live";
type TableExpectation = { label: string; rows: Record<string, string[]> };
type PaperExpectation = {
  evidencePatterns: Record<string, string>;
  sourceLocationPatterns?: string[];
  limitationPattern?: string;
  setupPattern?: string;
  table?: TableExpectation;
  forbidTables?: string[];
};
type Case = {
  id: string;
  question: string;
  forbidClaims?: string[];
  expectPhenomenonFit: string;
  expectRubric: string;
  pipeline?: boolean;
  papers: Record<PaperName, PaperExpectation>;
};
type PaperSource = {
  arxivId: string;
  title?: string;
  fixture?: string;
  url?: string;
  expectTableCount: number;
};
type Loaded = { name: PaperName; html: string; candidate: ArxivCandidate; source: PaperSource };
type Block = { kind?: string; label?: string | null; text: string };

const REJECTED_CLAIM = "Formatting alone was proven to cause the differences";
const VALID_SENTENCE = "The metric fits the objective of the study [1].";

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

function squash(text: string): string {
  return text.replace(/\s+/g, " ");
}

function hasPattern(text: string, pattern: string): boolean {
  return new RegExp(pattern.replace(/\s+/g, "\\s+"), "i").test(squash(text));
}

function hasTable(text: string, table: TableExpectation): boolean {
  const flat = squash(text);
  if (!flat.includes(table.label)) return false;
  return Object.entries(table.rows).every(([name, values]) => {
    const row = new RegExp(`${name.replace(/\./g, "\\.")}\\b[^A-Za-z]*?${values.map((v) => v.replace(/[.-]/g, "\\$&")).join("[^A-Za-z]*?")}`);
    return row.test(flat);
  });
}

function numberedTables(text: string): string[] {
  return [...text.matchAll(/(?:^|\n)(Table \d+): /g)].map((match) => match[1]);
}

async function loadPaper(name: PaperName, source: PaperSource): Promise<Loaded> {
  if (source.fixture) {
    const html = readFileSync(resolve(source.fixture), "utf8");
    return {
      name,
      html,
      source,
      candidate: {
        arxivId: source.arxivId,
        title: source.title ?? source.arxivId,
        abstract: squash(html.match(/ltx_abstract[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? ""),
        authors: ["Synthetic Author"],
        publishedAt: new Date("2026-01-01"),
        version: "v1",
        primaryUrl: `https://arxiv.org/abs/${source.arxivId}`,
        licenseUrl: null,
        sourcePermission: "unknown",
      },
    };
  }
  const { parseArxivEntries } = await import("../src/lib/kb/arxiv-search");
  const [page, feed] = await Promise.all([
    fetch(source.url!, { headers: { "User-Agent": "EvalsPulse/0.1 (local; paper evidence check)" } }),
    fetch(`https://export.arxiv.org/api/query?id_list=${source.arxivId}`),
  ]);
  if (!page.ok || !feed.ok) throw new Error(`arXiv returned ${page.status} and ${feed.status}`);
  const candidate = parseArxivEntries(await feed.text())[0];
  if (!candidate) throw new Error(`arXiv has no entry for ${source.arxivId}`);
  return { name, html: await page.text(), source, candidate };
}

async function checkExtraction(paper: Loaded, table: TableExpectation) {
  const { extractScientificSectionsFromHtml } = await import("../src/lib/kb/arxiv-extract");
  const extracted = extractScientificSectionsFromHtml(paper.html) as ReturnType<
    typeof extractScientificSectionsFromHtml
  > & { blocks?: Block[] };
  const text = extracted.scientific.map((section) => section.text).join("\n\n");
  const blocks: Block[] =
    extracted.blocks ?? extracted.scientific.flatMap((s) => s.text.split(/\n{2,}/).map((t) => ({ text: t })));
  check(`${paper.name}: LaTeX annotations stay out of the text`, !/\\(?:text|mathrm|frac)\{/.test(text));
  check(
    `${paper.name}: arXiv page text is not a paper section`,
    !extracted.scientific.some((s) => /instructions for reporting errors/i.test(s.sectionPath)),
  );
  check(
    `${paper.name}: ${paper.source.expectTableCount} tables counted, equation layouts excluded`,
    extracted.tableCount === paper.source.expectTableCount,
    `counted ${extracted.tableCount}`,
  );
  check(
    `${paper.name}: ${table.label} is one block with its caption and rows`,
    blocks.some((block) => hasTable(block.text, table)),
  );
  return extracted;
}

async function payloadOf(paper: Loaded): Promise<ArxivPaperPayload> {
  const { extractScientificSectionsFromHtml } = await import("../src/lib/kb/arxiv-extract");
  const extracted = extractScientificSectionsFromHtml(paper.html);
  return {
    ...paper.candidate,
    pdfUrl: "",
    htmlUrl: "",
    fullText: extracted.scientific.map((section) => section.text).join("\n\n"),
    sections: extracted.scientific,
    blocks: extracted.blocks,
    contentLevel: "full_text",
    extractionQuality: "high",
    extractionNotes: "",
    fetchResult: "html",
  } as ArxivPaperPayload;
}

async function selectPassages(
  paper: Loaded,
  question: string,
): Promise<{ hits: EvidenceHit[]; linked: Array<{ criterionId: string; chunkId: string }> }> {
  const { selectCandidatePassages } = await import("../src/lib/kb/paper-passages");
  const { analyzeQuery } = await import("../src/lib/research/query-analyzer");
  const { selectRubricsByRule } = await import("../src/lib/research/rubric-selector");
  const { extractEvidence } = await import("../src/lib/research/evidence-extractor");
  const profile = await analyzeQuery(question);
  const payload = await payloadOf(paper);
  const selection = selectCandidatePassages(paper.candidate, payload, { query: question, profile });
  const linked = extractEvidence(selection.hits, selectRubricsByRule(profile, question));
  return { hits: selection.hits, linked };
}

async function checkSelection(paper: Loaded, testCase: Case) {
  const expected = testCase.papers[paper.name];
  const label = `${paper.name}/${testCase.id}`;
  const { hits, linked } = await selectPassages(paper, testCase.question);
  const all = hits.map((hit) => `${hit.sectionPath}\n${hit.text}`).join("\n\n");
  console.log(
    `  ${label} selected: ${hits.map((hit) => `${hit.sectionPath}${hit.phenomenonFit ? ` (${hit.phenomenonFit})` : ""}`).join(" | ")}`,
  );
  check(`${label}: at most 8 passages`, hits.length <= 8, String(hits.length));
  for (const [name, pattern] of Object.entries(expected.evidencePatterns)) {
    const found = hits.filter((hit) => hasPattern(hit.text, pattern));
    check(`${label}: selects ${name}`, found.length > 0);
    check(
      `${label}: ${name} has fit ${testCase.expectPhenomenonFit}`,
      found.some((hit) => hit.phenomenonFit === testCase.expectPhenomenonFit),
      found.map((hit) => hit.phenomenonFit ?? "none").join(", "),
    );
    check(
      `${label}: ${name} is linked to ${testCase.expectRubric}`,
      found.some((hit) => linked.some((row) => row.criterionId === testCase.expectRubric && row.chunkId === hit.chunkId)),
    );
  }
  for (const location of expected.sourceLocationPatterns ?? []) {
    check(`${label}: covers ${location}`, all.includes(location));
  }
  if (expected.table) check(`${label}: selects ${expected.table.label} with its values`, hits.some((hit) => hasTable(hit.text, expected.table!)));
  if (expected.limitationPattern) check(`${label}: selects the limitations`, hasPattern(all, expected.limitationPattern));
  if (expected.setupPattern) check(`${label}: selects the setup`, hasPattern(all, expected.setupPattern));
  const tables = hits.flatMap((hit) => numberedTables(hit.text));
  const wrong = (expected.forbidTables ?? []).filter((table) => tables.includes(table));
  check(`${label}: leaves out tables about something else`, wrong.length === 0, wrong.join(", "));
}

type Captured = { stage: string; prompt: string };

function atomFeed(candidate: ArxivCandidate): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<feed><entry><id>http://arxiv.org/abs/${candidate.arxivId}${candidate.version ?? "v1"}</id><title>${escape(candidate.title)}</title><summary>${escape(candidate.abstract)}</summary><published>2024-08-23T00:00:00Z</published><author><name>A. Author</name></author></entry></feed>`;
}

function stageOf(system: string): string {
  if (system.startsWith("Extract a structured")) return "analysis";
  if (system.startsWith("Select evaluation rubric")) return "rubrics";
  if (system.startsWith("Judge whether")) return "sufficiency";
  if (system.startsWith("You are an independent verifier")) return "verification";
  if (system.startsWith("You are EvalsPulse")) return "synthesis";
  return "summary";
}

/** Answers arXiv and OpenAI requests, and records what each model stage was sent. */
function stubNetwork(paper: Loaded, expected: PaperExpectation) {
  const captured: Captured[] = [];
  const pageFetches: string[] = [];
  const patterns = Object.values(expected.evidencePatterns);
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

  const reply = (stage: string, user: string): string => {
    if (stage === "analysis") return "{}";
    if (stage === "rubrics") return JSON.stringify({ criteria: [] });
    if (stage === "sufficiency") {
      const found = patterns.every((pattern) => hasPattern(user, pattern));
      const criteria = (JSON.parse(user) as { criteria: Array<{ id: string }> }).criteria;
      return JSON.stringify({
        criteria: criteria.map((row) => ({
          id: row.id,
          status: found ? "supported" : "missing",
          contextFit: found ? "direct" : "none",
          reason: found ? "The passages report the effect." : "No passage reports the effect.",
        })),
      });
    }
    if (stage === "verification") {
      return JSON.stringify({
        evidenceSufficient: true,
        contradictionsRepresented: true,
        limitationsCommunicated: true,
        unsupportedClaims: [
          { claim: `${REJECTED_CLAIM}.`, reason: "The templates also differ in wording.", passageIds: [1] },
        ],
        rubricCoverage: ["EQ06"],
        requiresRevision: true,
        notes: "One claim is not supported.",
      });
    }
    if (stage === "synthesis") {
      const passages = user.slice(user.indexOf("Evidence:\n")).split(/\n\n(?=\[\d+\] )/);
      const cite = (pattern: string) => Math.max(1, passages.findIndex((passage) => hasPattern(passage, pattern)) + 1);
      return [
        `Accuracy changes with the template [${cite(patterns[0])}].`,
        `Position preference changes with the template [${cite(patterns[1] ?? patterns[0])}].`,
        VALID_SENTENCE,
        `${REJECTED_CLAIM} [${cite(patterns[0])}].`,
      ].join(" ");
    }
    return "A short summary.";
  };

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("export.arxiv.org")) return new Response(atomFeed(paper.candidate), { status: 200 });
    if (url.includes("arxiv.org/html/")) {
      pageFetches.push(url);
      return new Response(paper.html, { status: 200 });
    }
    if (url.includes("/embeddings")) {
      const body = JSON.parse(String(init?.body)) as { input: string[]; encoding_format?: string };
      const vector = new Float32Array(8).fill(0.5);
      const embedding =
        body.encoding_format === "base64" ? Buffer.from(vector.buffer).toString("base64") : [...vector];
      return json({ object: "list", data: body.input.map((_, index) => ({ object: "embedding", index, embedding })) });
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const stage = stageOf(body.messages[0].content);
      captured.push({ stage, prompt: body.messages[1].content });
      return json({
        id: "stub",
        object: "chat.completion",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: reply(stage, body.messages[1].content) } }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      });
    }
    throw new Error(`Unexpected request to ${url}`);
  }) as typeof fetch;
  return { captured, pageFetches, restore: () => (globalThis.fetch = original) };
}

/** Knowledge base passages that share the question's words but never report the effect. */
async function seedDistractors() {
  const { prisma } = await import("../src/lib/db/prisma");
  const { hashEmbed, LOCAL_EMBED_MODEL } = await import("../src/lib/kb/embed");
  const filler =
    "An LLM judge reads a prompt with the evaluation instructions. LLM judges give a judge verdict and an evaluation score. A superficial cue can lead to a misleading preference, so a controlled comparison is useful for LLM judges. The metric definition and the metric rationale describe the objective alignment of the evaluation. The prompt formatting of the judge follows the instructions.";
  for (let index = 0; index < 6; index++) {
    const doc = await prisma.researchDocument.create({
      data: {
        externalKey: `distractor:${index}`,
        title: `LLM judges and evaluation prompt practice, part ${index + 1}`,
        primaryUrl: `https://example.org/${index}`,
        sourceKind: "other",
        contentLevel: "full_text",
        ingestStatus: "chunked",
        tagsJson: JSON.stringify(["seed"]),
      },
    });
    for (let chunk = 0; chunk < 2; chunk++) {
      const text = `${filler} ${filler} Note ${index}-${chunk}.`;
      await prisma.documentChunk.create({
        data: {
          documentId: doc.id,
          chunkIndex: chunk,
          sectionPath: "Overview",
          text,
          contentHash: `${index}-${chunk}`,
          chunkerVersion: "test",
          embeddingJson: JSON.stringify(hashEmbed(text)),
          embeddingModel: LOCAL_EMBED_MODEL,
        },
      });
    }
  }
}

/** A paper with an open license is stored whole, and a later question can reach any part of it. */
async function checkCache(paper: Loaded, testCase: Case) {
  const { prisma } = await import("../src/lib/db/prisma");
  const { flushPaperCache, searchPaperCache } = await import("../src/lib/kb/paper-cache");
  const { analyzeQuery } = await import("../src/lib/research/query-analyzer");
  const { phenomenonFocus } = await import("../src/lib/research/phenomenon");
  await prisma.documentChunk.deleteMany();
  await prisma.researchDocument.deleteMany();
  const candidate: ArxivCandidate = { ...paper.candidate, sourcePermission: "open" };
  await flushPaperCache([{ candidate, payload: await payloadOf(paper) }]);
  const focus = phenomenonFocus(testCase.question, await analyzeQuery(testCase.question));
  const hits = await searchPaperCache(testCase.question, 8, focus);
  const expected = testCase.papers[paper.name];
  for (const [name, pattern] of Object.entries(expected.evidencePatterns)) {
    check(
      `${paper.name}: the cache finds ${name} beyond a paper's first four chunks`,
      hits.some((hit) => hit.chunkIndex > 3 && hasPattern(hit.text, pattern)),
      hits.map((hit) => `${hit.sectionPath} ${hit.chunkIndex}`).join(", "),
    );
  }
}

async function checkPipeline(paper: Loaded, testCase: Case) {
  const { prisma } = await import("../src/lib/db/prisma");
  const { answerResearchQuery } = await import("../src/lib/research/pipeline");
  const { loadTraceDetail } = await import("../src/lib/research/tracer");
  const expected = testCase.papers[paper.name];
  await prisma.documentChunk.deleteMany();
  await prisma.researchDocument.deleteMany();
  await seedDistractors();

  for (const run of ["first", "repeat"] as const) {
    const label = `${paper.name}/${run} question`;
    const network = stubNetwork(paper, expected);
    let result;
    try {
      result = await answerResearchQuery(testCase.question, { persist: true, liveArxiv: true });
    } finally {
      network.restore();
    }
    const last = (stage: string) => [...network.captured].reverse().find((row) => row.stage === stage)?.prompt ?? "";
    console.log(
      `  ${label} prompt characters: ${["sufficiency", "synthesis", "verification"].map((stage) => `${stage} ${last(stage).length}`).join(", ")}`,
    );
    check(`${label}: the full text is fetched`, network.pageFetches.length > 0);
    for (const stage of ["sufficiency", "synthesis", "verification"]) {
      const prompt = last(stage).replace(/\\n/g, "\n");
      const missing = Object.entries(expected.evidencePatterns)
        .filter(([, pattern]) => !hasPattern(prompt, pattern))
        .map(([name]) => name);
      if (expected.table && !hasTable(prompt, expected.table)) missing.push(expected.table.label);
      if (expected.limitationPattern && !hasPattern(prompt, expected.limitationPattern)) missing.push("limitations");
      check(`${label}: ${stage} sees the findings, the table and the limitations`, missing.length === 0, `missing ${missing.join(", ")}`);
    }
    check(
      `${label}: ${testCase.expectRubric} is supported`,
      (result.evidenceMatrix as { rows: Array<{ criterionId: string; status: string }> }).rows.some(
        (row) => row.criterionId === testCase.expectRubric && row.status === "supported",
      ),
    );
    for (const claim of testCase.forbidClaims ?? []) {
      check(`${label}: the rejected claim is removed`, !result.answer.includes(claim));
    }
    check(`${label}: a valid sentence containing "objective" stays`, result.answer.includes(VALID_SENTENCE));
    check(
      `${label}: the answer says the templates also differ in wording`,
      /wording/i.test(result.answer) && /alone/i.test(result.answer),
    );

    const trace = result.traceId ? await loadTraceDetail(result.traceId) : null;
    const stages = new Set(trace?.stages.map((stage) => stage.stage) ?? []);
    const absent = [
      "paper_chunk",
      "paper_table_extract",
      "paper_passage_rank",
      "paper_result_select",
      "evidence_phenomenon_classify",
      "evidence_context_diff",
    ].filter((stage) => !stages.has(stage));
    check(`${label}: the trace records each evidence step`, absent.length === 0, `missing ${absent.join(", ")}`);
    const verify = trace?.stages.find((stage) => stage.stage === "claim_verify")?.outputJson ?? "";
    check(
      `${label}: the trace keeps the rejected claim, its reason and its passages`,
      verify.includes(REJECTED_CLAIM) && verify.includes("The templates also differ in wording.") && /"passageIds":\["/.test(verify),
    );
    const stored = await prisma.documentChunk.findMany({
      where: { document: { arxivId: paper.candidate.arxivId } },
      select: { sectionPath: true },
    });
    check(
      `${label}: only the abstract is saved when the license is unknown`,
      stored.length > 0 && stored.every((chunk) => chunk.sectionPath === "abstract"),
    );
  }
}

async function main() {
  const dataset = JSON.parse(readFileSync(resolve("evals/paper-evidence.json"), "utf8")) as {
    papers: Record<PaperName, PaperSource>;
    cases: Case[];
  };
  const names: PaperName[] = process.argv.includes("--offline") ? ["synthetic"] : ["synthetic", "live"];

  // A throwaway database and trace log keep the stubbed runs out of the user's own.
  const dir = mkdtempSync(join(tmpdir(), "evalspulse-paper-evidence-"));
  process.env.DATABASE_URL = `file:${join(dir, "check.db")}`;
  process.env.EVALSPULSE_TRACE_DIR = dir;
  process.env.OPENAI_API_KEY = "stub-key-for-paper-evidence-check";
  delete process.env.OPENAI_BASE_URL;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "pipe", shell: process.platform === "win32" });

  try {
    for (const name of names) {
      console.log(`${name} paper`);
      const paper = await loadPaper(name, dataset.papers[name]);
      const network = stubNetwork(paper, dataset.cases[0].papers[name]);
      try {
        await checkExtraction(paper, dataset.cases[0].papers[name].table!);
        for (const testCase of dataset.cases) await checkSelection(paper, testCase);
      } finally {
        network.restore();
      }
      for (const testCase of dataset.cases.filter((row) => row.pipeline)) await checkPipeline(paper, testCase);
      if (name === "synthetic") {
        const cacheNetwork = stubNetwork(paper, dataset.cases[0].papers[name]);
        try {
          await checkCache(paper, dataset.cases[0]);
        } finally {
          cacheNetwork.restore();
        }
      }
    }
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
