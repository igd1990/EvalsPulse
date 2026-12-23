import "dotenv/config";
import { evidenceForAllCriteria, evidenceForCriterion } from "../src/lib/research/registry-evidence";

async function main() {
  const idFlag = process.argv.indexOf("--id");
  if (idFlag >= 0 && process.argv[idFlag + 1]) {
    const result = await evidenceForCriterion(process.argv[idFlag + 1]);
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const results = await evidenceForAllCriteria();
  for (const row of results) {
    console.log(
      `${row.criterionId} ${row.status} maps=${row.maps.length} retrieved=${row.retrieved.length}`,
    );
  }
  const gaps = results.filter((row) => row.status === "gap");
  process.exit(gaps.length === results.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
