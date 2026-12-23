import "dotenv/config";
import { ingestSeedCorpus, kbStats } from "../src/lib/kb/ingest";
import { upsertPaperMaps } from "../src/lib/research/paper-maps";

async function main() {
  const args = process.argv.slice(2);
  let limit: number | undefined;
  const arxivIds: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--limit" && args[i + 1]) {
      limit = Number(args[++i]);
    } else if (args[i] === "--id" && args[i + 1]) {
      arxivIds.push(args[++i]);
    }
  }

  console.log("Seeding EvalsPulse research KB…");
  const results = await ingestSeedCorpus({
    limit,
    arxivIds: arxivIds.length ? arxivIds : undefined,
  });

  for (const r of results) {
    if (r.status === "upserted") {
      console.log(
        `  [ok] ${r.arxivId} chunks=${r.chunks} level=${r.contentLevel} id=${r.documentId}`,
      );
    } else {
      console.log(`  [fail] ${r.arxivId}: ${r.error}`);
    }
  }

  const maps = await upsertPaperMaps();
  console.log(`paper-criterion maps upserted: ${maps}`);

  const stats = await kbStats();
  console.log(`KB totals: documents=${stats.documents} chunks=${stats.chunks}`);
  const failed = results.some((r) => r.status === "failed");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
