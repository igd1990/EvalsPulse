import "dotenv/config";
import { summarizeBackfill } from "../src/lib/summarize";

function parseArgs(argv: string[]) {
  let limit = 50;
  let force = false;
  let id: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--force") force = true;
    else if (arg === "--limit") {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n)) throw new Error("--limit requires a number");
      limit = n;
    } else if (arg === "--id") {
      id = argv[++i];
      if (!id) throw new Error("--id requires an item id");
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run summarize [-- --limit N] [-- --force] [-- --id <cuid>]`);
      process.exit(0);
    }
  }

  return { limit, force, id };
}

async function main() {
  const { limit, force, id } = parseArgs(process.argv.slice(2));
  console.log(
    id
      ? `Summarizing item ${id}…`
      : `Summarizing up to ${limit} item(s)${force ? " (force)" : ""}…`,
  );

  const result = await summarizeBackfill({
    limit,
    force,
    itemIds: id ? [id] : undefined,
  });

  if (result.skippedReason) {
    console.log(result.skippedReason);
  }

  console.log(
    `Done: attempted=${result.attempted} summarized=${result.summarized} skipped=${result.skipped} errors=${result.errors}`,
  );

  for (const r of result.results) {
    if (r.status === "summarized") {
      console.log(`  [ok] ${r.itemId}: ${r.aiSummary}`);
    } else if (r.status === "error") {
      console.log(`  [error] ${r.itemId}: ${r.error}`);
    } else if (r.error) {
      console.log(`  [skipped] ${r.itemId}: ${r.error}`);
    }
  }

  process.exit(result.errors > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
