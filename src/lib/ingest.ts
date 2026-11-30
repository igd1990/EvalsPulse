import { autoLabelItems, type AutoLabelRunResult } from "@/lib/auto-label";
import { prisma } from "@/lib/db/prisma";
import { adapters } from "@/lib/sources";
import { canonicalizeUrl, type NormalizedItem } from "@/lib/sources/types";

export type IngestResult = {
  sourceId: string;
  fetched: number;
  inserted: number;
  skipped: number;
  error?: string;
};

export type IngestWithLabelsResult = {
  ingest: IngestResult[];
  autoLabel?: AutoLabelRunResult;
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

async function upsertItem(
  sourceId: string,
  item: NormalizedItem,
): Promise<{ outcome: "inserted" | "skipped"; itemId?: string }> {
  const url = canonicalizeUrl(item.url);

  const existingByUrl = await prisma.item.findUnique({ where: { url } });
  if (existingByUrl) return { outcome: "skipped" };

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
  const { ingest } = await runIngestAndLabel(sourceFilter, { label: false });
  return ingest;
}

/**
 * Fetch + dedupe items, then (by default) auto-label newly inserted rows
 * in-process via OpenAI when OPENAI_API_KEY is set.
 */
export async function runIngestAndLabel(
  sourceFilter?: string,
  options: { label?: boolean } = {},
): Promise<IngestWithLabelsResult> {
  const shouldLabel = options.label !== false;
  await ensureSources();
  const selected = sourceFilter
    ? adapters.filter((a) => a.sourceId === sourceFilter)
    : adapters;

  const results: IngestResult[] = [];
  const insertedIds: string[] = [];

  for (const adapter of selected) {
    const result: IngestResult = {
      sourceId: adapter.sourceId,
      fetched: 0,
      inserted: 0,
      skipped: 0,
    };
    try {
      const items = await adapter.fetchNew();
      result.fetched = items.length;
      for (const item of items) {
        const { outcome, itemId } = await upsertItem(adapter.sourceId, item);
        if (outcome === "inserted") {
          result.inserted += 1;
          if (itemId) insertedIds.push(itemId);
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
  if (shouldLabel && insertedIds.length > 0) {
    autoLabel = await autoLabelItems(insertedIds);
  }

  return { ingest: results, autoLabel };
}
