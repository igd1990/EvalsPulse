import "dotenv/config";
import { embedMissingChunks, embeddingStats } from "../src/lib/kb/embed";

async function main() {
  const force = process.argv.includes("--force");
  console.log("Embedding KB chunks…");
  const result = await embedMissingChunks({ force });
  const stats = await embeddingStats();
  console.log(
    `updated=${result.updated} model=${result.model} embedded=${stats.embedded}/${stats.chunks}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
