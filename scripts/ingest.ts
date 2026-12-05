import "dotenv/config";
import { runIngestAndLabel } from "../src/lib/ingest";

async function main() {
  const source = process.argv[2]; // optional: arxiv | google-news
  console.log("Ingesting EvalsPulse…");
  const { ingest, autoLabel, summarize } = await runIngestAndLabel(source);
  for (const r of ingest) {
    const status = r.error
      ? `ERROR ${r.error}`
      : `fetched=${r.fetched} inserted=${r.inserted} refreshed=${r.refreshed} skipped=${r.skipped}`;
    console.log(`  [${r.sourceId}] ${status}`);
  }

  if (autoLabel) {
    if (autoLabel.skippedReason) {
      console.log(`Auto-label: ${autoLabel.skippedReason}`);
    } else {
      console.log(
        `Auto-label: attempted=${autoLabel.attempted} labeled=${autoLabel.labeled} skipped=${autoLabel.skipped} errors=${autoLabel.errors}`,
      );
      for (const r of autoLabel.results) {
        if (r.status === "labeled") {
          console.log(
            `  [labeled] ${r.itemId} → ${r.labels.length ? r.labels.join(", ") : "(none)"}`,
          );
        } else if (r.status === "error") {
          console.log(`  [error] ${r.itemId}: ${r.error}`);
        }
      }
    }
  } else {
    console.log("Auto-label: no new/refreshed items to label");
  }

  if (summarize) {
    if (summarize.skippedReason) {
      console.log(`Summarize: ${summarize.skippedReason}`);
    } else {
      console.log(
        `Summarize: attempted=${summarize.attempted} summarized=${summarize.summarized} skipped=${summarize.skipped} errors=${summarize.errors}`,
      );
      for (const r of summarize.results) {
        if (r.status === "summarized") {
          console.log(`  [summarized] ${r.itemId}`);
        } else if (r.status === "error") {
          console.log(`  [error] ${r.itemId}: ${r.error}`);
        }
      }
    }
  } else {
    console.log("Summarize: no new/refreshed items to summarize");
  }

  const failed =
    ingest.some((r) => r.error) ||
    Boolean(autoLabel && autoLabel.errors > 0) ||
    Boolean(summarize && summarize.errors > 0);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
