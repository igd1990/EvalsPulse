import "dotenv/config";
import { writeFileSync } from "fs";
import { prisma } from "../src/lib/db/prisma";

async function main() {
  const rows = await prisma.chatFeedback.findMany({
    orderBy: { createdAt: "asc" },
  });
  const lines = [];
  for (const row of rows) {
    const trace = row.traceId
      ? await prisma.chatTrace.findUnique({
          where: { id: row.traceId },
          include: { stages: true },
        })
      : null;
    const lifecycle = trace?.stages.find((stage) => stage.stage === "claim_lifecycle");
    let escaped = false;
    if (lifecycle) {
      try {
        const parsed = JSON.parse(lifecycle.outputJson) as { detail?: { escaped?: unknown[] }; escaped?: unknown[] };
        const ids = parsed.detail?.escaped ?? parsed.escaped ?? [];
        escaped = Array.isArray(ids) && ids.length > 0;
      } catch {
        escaped = false;
      }
    }
    lines.push(
      JSON.stringify({
        id: row.id,
        sessionId: row.sessionId,
        traceId: row.traceId,
        mode: trace?.mode ?? null,
        unsupportedClaimEscaped: escaped,
        helpful: row.helpful,
        comment: row.comment,
        missedConsideration: row.missedConsideration,
        irrelevantMetric: row.irrelevantMetric,
        evidenceSupport: row.evidenceSupport,
        usableForDesign: row.usableForDesign,
        wouldAnswerDifferently: row.wouldAnswerDifferently,
        createdAt: row.createdAt.toISOString(),
      }),
    );
  }
  writeFileSync("datasets/researcher_feedback.jsonl", lines.join("\n") + (lines.length ? "\n" : ""));
  console.log(`Wrote ${lines.length} feedback rows`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
