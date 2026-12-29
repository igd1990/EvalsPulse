import "dotenv/config";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { retrieveEvidence, type RetrievalMode } from "../src/lib/kb/retrieve";
import { answerWithKb, citationCheck } from "../src/lib/kb/chat";
import { isEvalDomainQuestion } from "../src/lib/kb/domain";
import { getLlmConfig } from "../src/lib/llm/openai";

type Case = {
  id: string;
  question: string;
  expectArxiv: string[];
  expectRefuse?: boolean;
};

type Golden = { name: string; cases: Case[] };

function hitAtK(ids: Array<string | null>, expected: string[], k: number): boolean {
  if (expected.length === 0) return ids.length === 0;
  const top = new Set(ids.slice(0, k).filter(Boolean));
  return expected.some((id) => top.has(id));
}

async function runRetrieve(mode: RetrievalMode) {
  const golden = JSON.parse(
    readFileSync(join(process.cwd(), "evals/golden.json"), "utf8"),
  ) as Golden;
  const rows = [];
  let hits = 0;
  let scored = 0;
  for (const c of golden.cases) {
    if (c.expectRefuse) {
      const refuse = !isEvalDomainQuestion(c.question);
      rows.push({ id: c.id, mode, refuse, ok: refuse });
      if (refuse) hits += 1;
      scored += 1;
      continue;
    }
    const evidence = await retrieveEvidence(c.question, { limit: 8, mode });
    const ok = hitAtK(
      evidence.map((e) => e.arxivId),
      c.expectArxiv,
      5,
    );
    rows.push({
      id: c.id,
      mode,
      ok,
      top: evidence.slice(0, 5).map((e) => e.arxivId),
    });
    scored += 1;
    if (ok) hits += 1;
  }
  return { mode, hitAt5: scored ? hits / scored : 0, hits, scored, rows };
}

async function runGenerate() {
  const golden = JSON.parse(
    readFileSync(join(process.cwd(), "evals/golden.json"), "utf8"),
  ) as Golden;
  const hasKey = Boolean(getLlmConfig());
  const rows = [];
  for (const c of golden.cases) {
    const result = await answerWithKb(c.question, { persist: false, limit: 8, liveArxiv: false });
    const cite = citationCheck(result.answer, result.citations);
    const refused = result.mode === "insufficient_evidence";
    const ok = c.expectRefuse ? refused : !refused && result.evidenceCount > 0;
    rows.push({
      id: c.id,
      mode: result.mode,
      evidenceCount: result.evidenceCount,
      citationOk: cite.ok,
      ok,
      hasKey,
    });
  }
  return { hasKey, rows, pass: rows.filter((r) => r.ok).length, total: rows.length };
}

async function main() {
  const modeArg = process.argv.includes("--ablate")
    ? "ablate"
    : process.argv.includes("--generate")
      ? "generate"
      : "retrieve";

  if (modeArg === "retrieve") {
    const report = await runRetrieve("hybrid");
    console.log(JSON.stringify(report, null, 2));
    writeFileSync("evals/last-retrieve.json", JSON.stringify(report, null, 2));
    process.exit(report.hits === report.scored ? 0 : 1);
  }

  if (modeArg === "ablate") {
    const lexical = await runRetrieve("lexical");
    const hybrid = await runRetrieve("hybrid");
    const report = { lexical, hybrid };
    console.log(
      JSON.stringify(
        {
          lexicalHitAt5: lexical.hitAt5,
          hybridHitAt5: hybrid.hitAt5,
        },
        null,
        2,
      ),
    );
    writeFileSync("evals/last-ablate.json", JSON.stringify(report, null, 2));
    return;
  }

  const report = await runGenerate();
  console.log(JSON.stringify({ pass: report.pass, total: report.total, hasKey: report.hasKey }, null, 2));
  writeFileSync("evals/last-generate.json", JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
