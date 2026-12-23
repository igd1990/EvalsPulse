import { readFileSync, writeFileSync } from "fs";
import { join } from "path";

type Case = {
  id: string;
  question: string;
  expectArxiv: string[];
};

const golden = JSON.parse(
  readFileSync(join(process.cwd(), "evals/golden.json"), "utf8"),
) as { cases: Case[] };

const lines = golden.cases.map((c) =>
  JSON.stringify({
    id: c.id,
    query: c.question,
    expected_sources: c.expectArxiv,
    rubric: "Prefer answers that cite the expected arXiv paper(s) and refuse off-corpus questions.",
  }),
);

writeFileSync("evals/ai_qual_export.jsonl", lines.join("\n") + "\n");
console.log(`Wrote ${lines.length} rows to evals/ai_qual_export.jsonl`);
