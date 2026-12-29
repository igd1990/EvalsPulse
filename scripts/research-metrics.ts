import "dotenv/config";
import { computeResearchMetrics } from "../src/lib/research/metrics";

async function main() {
  const metrics = await computeResearchMetrics();
  console.log(JSON.stringify(metrics, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
