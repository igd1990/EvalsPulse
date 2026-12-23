import { loadRegistry, registryVersion } from "../src/lib/research/registry";

const entries = loadRegistry({ reload: true });
const draft = entries.filter((row) => row.status === "draft").map((row) => row.id);
console.log(
  JSON.stringify(
    {
      count: entries.length,
      version: registryVersion(),
      ids: entries.map((row) => row.id),
      draft,
    },
    null,
    2,
  ),
);
if (entries.length !== 20) process.exit(1);
