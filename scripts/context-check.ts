import "dotenv/config";
import { readFileSync } from "fs";
import { resolve } from "path";
import { resolveFollowUp } from "../src/lib/chat/session";
import { analyzeQuery } from "../src/lib/research/query-analyzer";

type Case = {
  id: string;
  previousQuestion: string;
  question: string;
  expectContextDependency: boolean;
  expectDomains?: string[];
  forbidDomains?: string[];
  expectResearchTarget?: string[];
  expectPhenomenon?: string[];
};

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

async function main() {
  const dataset = JSON.parse(readFileSync(resolve("evals/context-resolution.json"), "utf8")) as {
    cases: Case[];
  };
  for (const testCase of dataset.cases) {
    const resolution = resolveFollowUp(testCase.question, [
      { role: "user", content: testCase.previousQuestion },
      { role: "assistant", content: "Previous answer." },
    ]);
    assert(
      resolution.contextDependency === testCase.expectContextDependency,
      `${testCase.id}: contextDependency ${resolution.contextDependency}`,
    );
    if (!testCase.expectContextDependency) {
      assert(
        resolution.rewrittenQuery === testCase.question,
        `${testCase.id}: standalone question was rewritten to ${resolution.rewrittenQuery}`,
      );
    } else {
      assert(
        resolution.rewrittenQuery.includes(testCase.previousQuestion),
        `${testCase.id}: follow-up dropped the previous question`,
      );
    }
    const profile = await analyzeQuery(resolution.rewrittenQuery);
    if (testCase.expectDomains) {
      assert(
        JSON.stringify(profile.domains) === JSON.stringify(testCase.expectDomains) ||
          testCase.expectDomains.every((domain) => profile.domains.includes(domain)),
        `${testCase.id}: domains ${profile.domains.join(",")}`,
      );
      if (testCase.expectDomains.length === 0) {
        assert(profile.domains.length === 0, `${testCase.id}: expected no domains, got ${profile.domains.join(",")}`);
      }
    }
    for (const domain of testCase.forbidDomains ?? []) {
      assert(!profile.domains.includes(domain), `${testCase.id}: contaminated by domain ${domain}`);
    }
    for (const target of testCase.expectResearchTarget ?? []) {
      assert(
        (profile.researchTarget ?? []).some((item) => item.toLowerCase().includes(target.toLowerCase())),
        `${testCase.id}: missing research target ${target}`,
      );
    }
    for (const phenomenon of testCase.expectPhenomenon ?? []) {
      assert(
        (profile.phenomenon ?? []).some((item) => item.toLowerCase().includes(phenomenon.toLowerCase())),
        `${testCase.id}: missing phenomenon ${phenomenon}`,
      );
    }
  }
  console.log(JSON.stringify({ ok: true, cases: dataset.cases.length }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
