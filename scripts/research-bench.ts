import "dotenv/config";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { analyzeQuery } from "../src/lib/research/query-analyzer";
import { selectApplicableRubrics } from "../src/lib/research/rubric-selector";
import { answerWithKb, citationCheck } from "../src/lib/kb/chat";
import { evidenceForCriterion } from "../src/lib/research/registry-evidence";
import type { PipelineId } from "../src/lib/research/types";

type QueryRow = { id: string; category: string; question: string; heldOut?: boolean };
type GoldRubric = { id: string; required: string[] };
type GoldEvidence = { id: string; papers: string[] };

function readJsonl<T>(path: string): T[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function prf(selected: string[], gold: string[]) {
  const sel = new Set(selected);
  const g = new Set(gold);
  const tp = [...sel].filter((id) => g.has(id)).length;
  return {
    precision: sel.size ? tp / sel.size : 0,
    recall: g.size ? tp / g.size : 1,
  };
}

async function runSelector() {
  const gold = JSON.parse(
    readFileSync(join(process.cwd(), "evals/selector-queries.json"), "utf8"),
  ) as { cases: Array<{ id: string; question: string; expectRequired: string[] }> };
  const rows = [];
  for (const c of gold.cases) {
    const profile = await analyzeQuery(c.question);
    const selected = await selectApplicableRubrics(profile, c.question);
    const required = selected
      .filter((row) => row.applicability === "required")
      .map((row) => row.id);
    const scores = prf(required, c.expectRequired);
    const missingEq03 =
      c.expectRequired.includes("EQ03") && !required.includes("EQ03");
    rows.push({ id: c.id, required, ...scores, missingEq03, ok: scores.recall === 1 && !missingEq03 });
  }
  const pass = rows.filter((row) => row.ok).length;
  const report = { pass, total: rows.length, rows };
  writeFileSync("evals/last-selector.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ pass, total: rows.length }, null, 2));
  process.exit(pass === rows.length ? 0 : 1);
}

async function runPipeline(pipeline: PipelineId, limit?: number) {
  const queries = readJsonl<QueryRow>(join(process.cwd(), "datasets/benchmark_queries.jsonl"));
  const goldR = new Map(
    readJsonl<GoldRubric>(join(process.cwd(), "datasets/gold_rubric_labels.jsonl")).map((row) => [
      row.id,
      row,
    ]),
  );
  const goldE = new Map(
    readJsonl<GoldEvidence>(join(process.cwd(), "datasets/gold_evidence.jsonl")).map((row) => [
      row.id,
      row,
    ]),
  );
  const subset = limit ? queries.slice(0, limit) : queries;
  const rows: Array<{
    id: string;
    pipeline: PipelineId;
    mode: string;
    latencyMs: number;
    rubricPrecision: number;
    rubricRecall: number;
    evidenceRecall: number;
    citationOk: boolean;
    unsupportedClaims: number;
    coverage: number;
    retrieveMs: number;
    generateMs: number;
    heldOut: boolean;
  }> = [];
  for (const query of subset) {
    const t0 = Date.now();
    const result = await answerWithKb(query.question, {
      persist: false,
      pipeline,
      liveArxiv: false,
    });
    const latencyMs = Date.now() - t0;
    const selected = Array.isArray(result.selectedCriteria)
      ? (result.selectedCriteria as Array<{ id: string; applicability: string }>)
          .filter((row) => row.applicability !== "not_applicable")
          .map((row) => row.id)
      : [];
    const gold = goldR.get(query.id);
    const rubric = gold ? prf(selected, gold.required) : { precision: 0, recall: 0 };
    const expectedPapers = goldE.get(query.id)?.papers ?? [];
    const retrieved = new Set(result.citations.map((c) => c.arxivId).filter(Boolean));
    const evidenceRecall = expectedPapers.length
      ? expectedPapers.filter((id) => retrieved.has(id)).length / expectedPapers.length
      : 1;
    const cite = citationCheck(result.answer, result.citations);
    const unsupported =
      result.verification &&
      typeof result.verification === "object" &&
      Array.isArray((result.verification as { unsupportedClaims?: string[] }).unsupportedClaims)
        ? (result.verification as { unsupportedClaims: string[] }).unsupportedClaims.length
        : 0;
    const coverage = gold
      ? gold.required.filter((id) => selected.includes(id) || result.answer.includes(id)).length /
        gold.required.length
      : 0;
    rows.push({
      id: query.id,
      pipeline,
      mode: result.mode,
      latencyMs,
      rubricPrecision: rubric.precision,
      rubricRecall: rubric.recall,
      evidenceRecall,
      citationOk: cite.ok,
      unsupportedClaims: unsupported,
      coverage,
      retrieveMs: result.retrieveMs ?? 0,
      generateMs: result.generateMs ?? 0,
      heldOut: Boolean(query.heldOut),
    });
  }
  const avg = (key: keyof (typeof rows)[number]) =>
    rows.reduce((sum, row) => sum + Number(row[key] ?? 0), 0) / (rows.length || 1);
  const report = {
    pipeline,
    n: rows.length,
    rubricPrecision: avg("rubricPrecision"),
    rubricRecall: avg("rubricRecall"),
    evidenceRecall: avg("evidenceRecall"),
    citationCorrectness: rows.filter((row) => row.citationOk).length / (rows.length || 1),
    coverage: avg("coverage"),
    unsupportedClaimRate: rows.filter((row) => row.unsupportedClaims > 0).length / (rows.length || 1),
    latencyMs: avg("latencyMs"),
    rows,
  };
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--selector")) {
    await runSelector();
    return;
  }
  if (args.includes("--registry-evidence")) {
    const ids = ["EQ01", "EQ02", "EQ03", "EQ14", "EQ19"];
    const rows = [];
    for (const id of ids) rows.push(await evidenceForCriterion(id));
    console.log(JSON.stringify(rows.map((row) => ({ id: row.criterionId, status: row.status })), null, 2));
    return;
  }
  const pipelineArg = args.find((arg) => /^[A-G]$/.test(arg)) as PipelineId | undefined;
  const limitFlag = args.indexOf("--limit");
  const limit = limitFlag >= 0 ? Number(args[limitFlag + 1]) : undefined;
  if (args.includes("--experiments")) {
    const configs: PipelineId[] = ["A", "B", "C", "D", "E", "F", "G"];
    const reports = [];
    for (const pipeline of configs) {
      reports.push(await runPipeline(pipeline, limit));
    }
    writeFileSync("evals/experiment-results.json", JSON.stringify(reports, null, 2));
    const csv = [
      "pipeline,n,rubricPrecision,rubricRecall,evidenceRecall,citationCorrectness,coverage,unsupportedClaimRate,latencyMs",
      ...reports.map((row) =>
        [
          row.pipeline,
          row.n,
          row.rubricPrecision.toFixed(3),
          row.rubricRecall.toFixed(3),
          row.evidenceRecall.toFixed(3),
          row.citationCorrectness.toFixed(3),
          row.coverage.toFixed(3),
          row.unsupportedClaimRate.toFixed(3),
          Math.round(row.latencyMs),
        ].join(","),
      ),
    ].join("\n");
    writeFileSync("evals/experiment-results.csv", csv + "\n");
    console.log(csv);
    return;
  }
  const report = await runPipeline(pipelineArg ?? "F", limit);
  writeFileSync("evals/last-research.json", JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify(
      {
        pipeline: report.pipeline,
        n: report.n,
        rubricRecall: report.rubricRecall,
        evidenceRecall: report.evidenceRecall,
        latencyMs: report.latencyMs,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
