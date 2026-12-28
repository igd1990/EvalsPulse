import { autoLabelItems, type AutoLabelRunResult } from "@/lib/auto-label";
import { prisma } from "@/lib/db/prisma";
import { adapters } from "@/lib/sources";
import { canonicalizeUrl, type NormalizedItem } from "@/lib/sources/types";
import { summarizeItems, type SummarizeRunResult } from "@/lib/summarize";
import { warmResearchCacheFromFeed } from "@/lib/kb/paper-cache";
import { LEGACY_SUMMARY_TRUNCATE } from "@/lib/text-limits";

export type IngestResult = {
  sourceId: string;
  fetched: number;
  inserted: number;
  skipped: number;
  /** Existing rows whose summary was refreshed to a fuller abstract/snippet. */
  refreshed: number;
  error?: string;
};

export type IngestWithLabelsResult = {
  ingest: IngestResult[];
  autoLabel?: AutoLabelRunResult;
  summarize?: SummarizeRunResult;
};

async function ensureSources() {
  for (const adapter of adapters) {
    await prisma.source.upsert({
      where: { id: adapter.sourceId },
      create: {
        id: adapter.sourceId,
        name: adapter.name,
        kind: adapter.kind,
        config: "{}",
      },
      update: {
        name: adapter.name,
        kind: adapter.kind,
      },
    });
  }
}

function needsFullerSummary(
  existing: string | null,
  incoming: string | null | undefined,
): boolean {
  const next = incoming?.trim() ?? "";
  if (!next) return false;
  const prev = existing?.trim() ?? "";
  if (!prev) return true;
  if (next.length <= prev.length) return false;
  // Legacy ingest sliced at 600 chars — refresh when we now have more text.
  if (prev.length <= LEGACY_SUMMARY_TRUNCATE && next.length > prev.length) {
    return true;
  }
  return next.length >= prev.length + 80;
}

async function upsertItem(
  sourceId: string,
  item: NormalizedItem,
): Promise<{
  outcome: "inserted" | "skipped" | "refreshed";
  itemId?: string;
}> {
  const url = canonicalizeUrl(item.url);

  const existingByUrl = await prisma.item.findUnique({ where: { url } });
  if (existingByUrl) {
    if (needsFullerSummary(existingByUrl.summary, item.summary)) {
      const updated = await prisma.item.update({
        where: { id: existingByUrl.id },
        data: {
          summary: item.summary ?? null,
          // Clear AI blurb so ingest can regenerate from the fuller abstract.
          aiSummary: null,
          aiSummarizedAt: null,
        },
      });
      return { outcome: "refreshed", itemId: updated.id };
    }
    return { outcome: "skipped" };
  }

  try {
    const created = await prisma.item.create({
      data: {
        sourceId,
        externalId: item.externalId,
        title: item.title,
        url,
        summary: item.summary ?? null,
        publishedAt: item.publishedAt ?? null,
        tags: JSON.stringify(item.tags ?? []),
        state: { create: { seenAt: null } },
      },
    });
    return { outcome: "inserted", itemId: created.id };
  } catch (err) {
    // Unique constraint race (url or sourceId+externalId)
    const message = err instanceof Error ? err.message : String(err);
    if (
      message.includes("Unique constraint") ||
      message.includes("UNIQUE constraint")
    ) {
      return { outcome: "skipped" };
    }
    throw err;
  }
}

export async function runIngest(
  sourceFilter?: string,
): Promise<IngestResult[]> {
  const { ingest } = await runIngestAndLabel(sourceFilter, {
    label: false,
    summarize: false,
  });
  return ingest;
}

/**
 * Fetch + dedupe items, then (by default) auto-label and AI-summarize newly
 * inserted/refreshed rows in-process via OpenAI when OPENAI_API_KEY is set.
 */
export async function runIngestAndLabel(
  sourceFilter?: string,
  options: { label?: boolean; summarize?: boolean } = {},
): Promise<IngestWithLabelsResult> {
  const shouldLabel = options.label !== false;
  const shouldSummarize = options.summarize !== false;
  await ensureSources();
  const selected = sourceFilter
    ? adapters.filter((a) => a.sourceId === sourceFilter)
    : adapters;

  const results: IngestResult[] = [];
  const pipelineIds: string[] = [];

  for (const adapter of selected) {
    const result: IngestResult = {
      sourceId: adapter.sourceId,
      fetched: 0,
      inserted: 0,
      skipped: 0,
      refreshed: 0,
    };
    try {
      const items = await adapter.fetchNew();
      result.fetched = items.length;
      for (const item of items) {
        const { outcome, itemId } = await upsertItem(adapter.sourceId, item);
        if (outcome === "inserted") {
          result.inserted += 1;
          if (itemId) pipelineIds.push(itemId);
        } else if (outcome === "refreshed") {
          result.refreshed += 1;
          if (itemId) pipelineIds.push(itemId);
        } else {
          result.skipped += 1;
        }
      }
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
    }
    results.push(result);
  }

  let autoLabel: AutoLabelRunResult | undefined;
  if (shouldLabel && pipelineIds.length > 0) {
    autoLabel = await autoLabelItems(pipelineIds);
  }

  let summarize: SummarizeRunResult | undefined;
  if (shouldSummarize && pipelineIds.length > 0) {
    summarize = await summarizeItems(pipelineIds);
  }

  if (!sourceFilter || sourceFilter === "arxiv") {
    await warmResearchCacheFromFeed();
  }

  return { ingest: results, autoLabel, summarize };
}
