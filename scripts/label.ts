/**
 * Backfill LLM auto-labels for feed items (seeded taxonomy only).
 *
 * Usage:
 *   npm run label              # up to 50 unlabeled items
 *   npm run label -- --limit 10
 *   npm run label -- --force   # re-label (preserves manual ItemLabels)
 *   npm run label -- --id <itemId> [--id ...]
 */
import "dotenv/config";
import { autoLabelBackfill } from "../src/lib/auto-label";
import { getLlmConfig } from "../src/lib/llm/openai";

function parseArgs(argv: string[]) {
  let limit: number | undefined;
  let force = false;
  const itemIds: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--force") {
      force = true;
    } else if (arg === "--limit") {
      const raw = argv[++i];
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 1) {
        throw new Error(`Invalid --limit value: ${raw}`);
      }
      limit = n;
    } else if (arg === "--id") {
      const id = argv[++i];
      if (!id) throw new Error("--id requires a value");
      itemIds.push(id);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  return { limit, force, itemIds };
}

async function main() {
  const { limit, force, itemIds } = parseArgs(process.argv.slice(2));

  const config = getLlmConfig();
  if (!config) {
    console.error(
      "OPENAI_API_KEY is not set. Add it to .env (see .env.example) and retry.",
    );
    process.exit(1);
  }

  console.log(
    `Auto-labeling with ${config.provider}/${config.model}` +
      (force ? " (force)" : "") +
      (itemIds.length ? ` ids=${itemIds.length}` : "") +
      (limit != null ? ` limit=${limit}` : "") +
      "…",
  );

  const result = await autoLabelBackfill({
    limit,
    force,
    itemIds: itemIds.length ? itemIds : undefined,
  });

  if (result.skippedReason) {
    console.log(result.skippedReason);
  }

  console.log(
    `Done: attempted=${result.attempted} labeled=${result.labeled} skipped=${result.skipped} errors=${result.errors}`,
  );

  for (const r of result.results) {
    if (r.status === "labeled") {
      console.log(
        `  [labeled] ${r.itemId} → ${r.labels.length ? r.labels.join(", ") : "(none)"}`,
      );
    } else if (r.status === "error") {
      console.log(`  [error] ${r.itemId}: ${r.error}`);
    } else {
      console.log(`  [skipped] ${r.itemId}${r.error ? `: ${r.error}` : ""}`);
    }
  }

  process.exit(result.errors > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
