import type { PassageSelection } from "@/lib/kb/paper-passages";
import { isFinding } from "@/lib/research/phenomenon";
import type { QueryTracer } from "@/lib/research/tracer";

const MAX_RANKED = 25;
const MAX_REJECTED = 12;

/** Records how one fetched paper became passages: its blocks, its tables, their ranking and what was picked. */
export async function tracePaperSelection(
  tracer: QueryTracer | undefined,
  arxivId: string,
  selection: PassageSelection,
): Promise<void> {
  if (!tracer || selection.blocks.length === 0) return;
  const { blocks, ranking } = selection;
  const count = (kind: string) => blocks.filter((block) => block.kind === kind).length;
  const sections = [...new Set(blocks.map((block) => block.sectionPath))];

  await tracer.stage({
    stage: "paper_chunk",
    moduleName: "paperBlocks",
    inputSummary: arxivId,
    decision: `${count("paragraph")} paragraphs, ${count("table")} tables, ${count("figure")} figures`,
    output: {
      arxivId,
      sections: sections.map((section) => ({
        section,
        blocks: blocks.filter((block) => block.sectionPath === section).length,
      })),
    },
    latencyMs: 0,
  });

  const ranked = ranking.map((row) => ({
    id: row.id,
    label: row.label,
    section: row.sectionPath,
    score: row.score,
    phenomenonFit: row.phenomenonFit,
    reasons: row.reasons,
    selectedAs: row.selectedAs,
  }));
  const columns = new Map(blocks.map((block) => [block.id, block]));
  const tables = ranking.filter((row) => row.kind === "table");
  await tracer.stage({
    stage: "paper_table_extract",
    moduleName: "paperBlocks",
    inputSummary: arxivId,
    decision: `${tables.length} tables, ${tables.filter((row) => row.selectedAs).length} selected`,
    output: {
      arxivId,
      tables: tables.map((row) => ({
        label: row.label,
        section: row.sectionPath,
        caption: columns.get(row.id)?.caption ?? null,
        columns: columns.get(row.id)?.columns ?? [],
        rows: columns.get(row.id)?.rows.length ?? 0,
        phenomenonFit: row.phenomenonFit,
        reasons: row.reasons,
        selected: row.selectedAs !== null,
      })),
    },
    latencyMs: 0,
  });

  await tracer.stage({
    stage: "paper_passage_rank",
    moduleName: "paperPassages",
    inputSummary: arxivId,
    decision: `${ranking.length} blocks ranked`,
    output: { arxivId, ranked: ranked.slice(0, MAX_RANKED) },
    latencyMs: 0,
  });

  const findings = ranked.filter((row) => isFinding(row.phenomenonFit ?? undefined));
  const rejected = findings.filter((row) => !row.selectedAs);
  await tracer.stage({
    stage: "paper_result_select",
    moduleName: "paperPassages",
    inputSummary: arxivId,
    decision: `${findings.length - rejected.length} findings selected, ${rejected.length} left out`,
    output: {
      arxivId,
      passages: selection.hits.map((hit) => ({
        id: hit.chunkId,
        role: hit.passageRole,
        section: hit.sectionPath,
        phenomenonFit: hit.phenomenonFit,
        reason: hit.phenomenonReason,
      })),
      selected: findings.filter((row) => row.selectedAs),
      rejected: rejected.slice(0, MAX_REJECTED),
    },
    latencyMs: 0,
  });
}
