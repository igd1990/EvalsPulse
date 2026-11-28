import "dotenv/config";
import { runIngest } from "../src/lib/ingest";

async function main() {
  const source = process.argv[2]; // optional: arxiv | google-news
  console.log("Ingesting EvalsPulse…");
  const results = await runIngest(source);
  for (const r of results) {
    const status = r.error
      ? `ERROR ${r.error}`
      : `fetched=${r.fetched} inserted=${r.inserted} skipped=${r.skipped}`;
    console.log(`  [${r.sourceId}] ${status}`);
  }
  const failed = results.some((r) => r.error);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
