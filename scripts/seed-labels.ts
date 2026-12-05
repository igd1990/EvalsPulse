/**
 * Upsert the label taxonomy into SQLite.
 * Creates missing taxonomy labels; leaves other user labels untouched.
 * Does not assign labels to items (LLM / manual attach does that).
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { TAXONOMY_LABELS } from "../src/lib/label-taxonomy";

async function main() {
  const prisma = new PrismaClient();
  try {
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    for (const entry of TAXONOMY_LABELS) {
      const existing = await prisma.label.findUnique({
        where: { name: entry.name },
      });

      if (!existing) {
        await prisma.label.create({
          data: { name: entry.name, color: entry.color },
        });
        created += 1;
        console.log(`  + created  ${entry.name} (${entry.color})`);
        continue;
      }

      if (existing.color !== entry.color) {
        await prisma.label.update({
          where: { id: existing.id },
          data: { color: entry.color },
        });
        updated += 1;
        console.log(`  ~ color    ${entry.name} → ${entry.color}`);
      } else {
        unchanged += 1;
        console.log(`  = exists   ${entry.name}`);
      }
    }

    console.log(
      `\nSeed complete: ${created} created, ${updated} color-updated, ${unchanged} unchanged (${TAXONOMY_LABELS.length} taxonomy labels).`,
    );
    console.log("No ItemLabel rows were written.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
