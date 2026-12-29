import "dotenv/config";
import { writeFileSync } from "fs";
import { prisma } from "../src/lib/db/prisma";

async function main() {
  const rows = await prisma.chatFeedback.findMany({
    orderBy: { createdAt: "asc" },
  });
  const lines = rows.map((row) =>
    JSON.stringify({
      id: row.id,
      sessionId: row.sessionId,
      traceId: row.traceId,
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
  writeFileSync("datasets/researcher_feedback.jsonl", lines.join("\n") + (lines.length ? "\n" : ""));
  console.log(`Wrote ${lines.length} feedback rows`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
