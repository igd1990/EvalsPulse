import { readFileSync, writeFileSync, existsSync } from "fs";

type Experiment = {
  pipeline: string;
  rows: Array<{
    id: string;
    rubricRecall: number;
    evidenceRecall: number;
    citationOk: boolean;
    unsupportedClaims: number;
  }>;
};

const path = "evals/experiment-results.json";
if (!existsSync(path)) {
  console.error("Run npm run bench:experiments first");
  process.exit(1);
}
const reports = JSON.parse(readFileSync(path, "utf8")) as Experiment[];
const full = reports.find((row) => row.pipeline === "F") ?? reports[reports.length - 1];
const failures = full.rows
  .filter(
    (row) =>
      row.rubricRecall < 1 ||
      row.evidenceRecall < 1 ||
      !row.citationOk ||
      row.unsupportedClaims > 0,
  )
  .map((row) => ({
    id: row.id,
    reasons: [
      row.rubricRecall < 1 ? "rubric_recall" : null,
      row.evidenceRecall < 1 ? "evidence_recall" : null,
      !row.citationOk ? "citation" : null,
      row.unsupportedClaims > 0 ? "unsupported_claim" : null,
    ].filter(Boolean),
  }));

const markdown = [
  "# Prioritized system failures",
  "",
  `Pipeline F failures: ${failures.length}`,
  "",
  ...failures.map((row, i) => `${i + 1}. ${row.id}: ${row.reasons.join(", ")}`),
  "",
].join("\n");
writeFileSync("docs/system-failures.md", markdown);
console.log(markdown);
