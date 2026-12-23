import { readFileSync } from "fs";
import { join } from "path";
import { prisma } from "@/lib/db/prisma";

export type PaperMapSeed = {
  arxivId: string;
  paperVersion: string | null;
  criterionId: string;
  evidenceType: string;
  section: string | null;
  finding: string;
  reviewStatus: string;
};

export function loadPaperMapSeed(): PaperMapSeed[] {
  const path = join(process.cwd(), "research/paper-criterion-maps.json");
  return JSON.parse(readFileSync(path, "utf8")) as PaperMapSeed[];
}

export async function upsertPaperMaps(): Promise<number> {
  const rows = loadPaperMapSeed();
  let written = 0;
  for (const row of rows) {
    if (row.reviewStatus === "human_verified") {
      throw new Error(
        `Seed map ${row.arxivId}/${row.criterionId} cannot start as human_verified`,
      );
    }
    const doc = await prisma.researchDocument.findFirst({
      where: { arxivId: row.arxivId },
      select: { id: true, version: true },
    });
    const section = row.section ?? "unspecified";
    await prisma.paperCriterionMap.upsert({
      where: {
        arxivId_criterionId_section: {
          arxivId: row.arxivId,
          criterionId: row.criterionId,
          section,
        },
      },
      create: {
        documentId: doc?.id ?? null,
        arxivId: row.arxivId,
        paperVersion: row.paperVersion ?? doc?.version ?? null,
        criterionId: row.criterionId,
        evidenceType: row.evidenceType,
        section,
        finding: row.finding,
        reviewStatus: "unreviewed",
      },
      update: {
        documentId: doc?.id ?? null,
        paperVersion: row.paperVersion ?? doc?.version ?? null,
        evidenceType: row.evidenceType,
        finding: row.finding,
        reviewStatus: "unreviewed",
      },
    });
    written += 1;
  }
  return written;
}

export async function mapsForCriterion(criterionId: string) {
  return prisma.paperCriterionMap.findMany({
    where: { criterionId },
    orderBy: [{ arxivId: "asc" }, { section: "asc" }],
  });
}
