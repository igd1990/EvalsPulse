import { prisma } from "@/lib/db/prisma";
import { TAXONOMY_LABELS } from "@/lib/label-taxonomy";
import { createChatCompletion, createOpenAIClient, getLlmConfig } from "@/lib/llm/openai";

export type AutoLabelItemResult = {
  itemId: string;
  status: "labeled" | "skipped" | "error";
  labels: string[];
  error?: string;
};

export type AutoLabelRunResult = {
  attempted: number;
  labeled: number;
  skipped: number;
  errors: number;
  skippedReason?: string;
  results: AutoLabelItemResult[];
};

const TAXONOMY_NAMES = TAXONOMY_LABELS.map((t) => t.name);
const TAXONOMY_SET = new Set(TAXONOMY_NAMES);

type SuggestPayload = { labels: string[] };

function buildSystemPrompt(): string {
  return [
    "You classify AI evaluation / LLM eval feed items.",
    "Return ONLY a JSON object: {\"labels\": string[]}.",
    "Choose zero or more labels strictly from the allowed taxonomy list.",
    "Do not invent labels, freeform tags, or synonyms outside the list.",
    "Prefer precision over recall — omit a label if unsure.",
    "",
    "Allowed labels:",
    ...TAXONOMY_NAMES.map((n) => `- ${n}`),
  ].join("\n");
}

function parseSuggestions(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Models sometimes wrap JSON in markdown fences
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("LLM response was not valid JSON");
    parsed = JSON.parse(match[0]);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error('LLM JSON must be an object with a "labels" array');
  }

  const labels = (parsed as SuggestPayload).labels;
  if (!Array.isArray(labels)) {
    throw new Error('LLM JSON must include a "labels" array');
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const entry of labels) {
    if (typeof entry !== "string") continue;
    const name = entry.trim();
    if (!TAXONOMY_SET.has(name) || seen.has(name)) continue;
    seen.add(name);
    unique.push(name);
  }
  return unique;
}

async function suggestLabelsForItem(input: {
  title: string;
  summary: string | null;
  url: string;
}): Promise<string[]> {
  const config = getLlmConfig();
  if (!config) throw new Error("OPENAI_API_KEY is not set");

  const client = createOpenAIClient(config);
  const userContent = [
    `Title: ${input.title}`,
    `URL: ${input.url}`,
    `Summary: ${input.summary?.trim() || "(none)"}`,
  ].join("\n");

  const completion = await createChatCompletion(client, {
    model: config.model,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: buildSystemPrompt() },
      { role: "user", content: userContent },
    ],
  });

  const content = completion.choices[0]?.message?.content?.trim();
  if (!content) throw new Error("Empty LLM response");
  return parseSuggestions(content);
}

/**
 * Apply taxonomy labels from the LLM.
 * Never deletes or mutates ItemLabel rows with origin=manual.
 * Replaces previous origin=auto rows with the new suggestion set.
 */
async function applyAutoLabels(
  itemId: string,
  labelNames: string[],
): Promise<string[]> {
  const taxonomyRows = await prisma.label.findMany({
    where: { name: { in: TAXONOMY_NAMES } },
  });
  const byName = new Map(taxonomyRows.map((r) => [r.name, r]));

  const resolvedIds: string[] = [];
  for (const name of labelNames) {
    const row = byName.get(name);
    if (row) resolvedIds.push(row.id);
  }

  await prisma.$transaction(async (tx) => {
    const existing = await tx.itemLabel.findMany({ where: { itemId } });
    const manualLabelIds = new Set(
      existing.filter((r) => r.origin === "manual").map((r) => r.labelId),
    );
    const autoLabelIds = new Set(
      existing.filter((r) => r.origin === "auto").map((r) => r.labelId),
    );

    const desiredAuto = new Set(
      resolvedIds.filter((id) => !manualLabelIds.has(id)),
    );

    const toRemove = [...autoLabelIds].filter((id) => !desiredAuto.has(id));
    if (toRemove.length > 0) {
      await tx.itemLabel.deleteMany({
        where: {
          itemId,
          origin: "auto",
          labelId: { in: toRemove },
        },
      });
    }

    for (const labelId of desiredAuto) {
      if (autoLabelIds.has(labelId)) continue;
      await tx.itemLabel.create({
        data: { itemId, labelId, origin: "auto" },
      });
    }

    await tx.item.update({
      where: { id: itemId },
      data: { autoLabeledAt: new Date() },
    });
  });

  return labelNames.filter((n) => byName.has(n));
}

export async function autoLabelItems(
  itemIds: string[],
): Promise<AutoLabelRunResult> {
  if (!getLlmConfig()) {
    return {
      attempted: 0,
      labeled: 0,
      skipped: itemIds.length,
      errors: 0,
      skippedReason: "OPENAI_API_KEY not set — skipping auto-label",
      results: itemIds.map((itemId) => ({
        itemId,
        status: "skipped" as const,
        labels: [],
        error: "OPENAI_API_KEY not set",
      })),
    };
  }

  // Ensure taxonomy labels exist in DB before assigning
  for (const entry of TAXONOMY_LABELS) {
    await prisma.label.upsert({
      where: { name: entry.name },
      create: { name: entry.name, color: entry.color },
      update: {},
    });
  }

  const results: AutoLabelItemResult[] = [];
  let labeled = 0;
  let skipped = 0;
  let errors = 0;

  for (const itemId of itemIds) {
    const item = await prisma.item.findUnique({ where: { id: itemId } });
    if (!item) {
      skipped += 1;
      results.push({
        itemId,
        status: "skipped",
        labels: [],
        error: "Item not found",
      });
      continue;
    }

    try {
      const names = await suggestLabelsForItem({
        title: item.title,
        summary: item.summary,
        url: item.url,
      });
      const applied = await applyAutoLabels(item.id, names);
      labeled += 1;
      results.push({ itemId: item.id, status: "labeled", labels: applied });
    } catch (err) {
      errors += 1;
      results.push({
        itemId: item.id,
        status: "error",
        labels: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    attempted: itemIds.length,
    labeled,
    skipped,
    errors,
    results,
  };
}

export type BackfillOptions = {
  /** Max items to process (default 50). */
  limit?: number;
  /** Re-run even when autoLabeledAt is set (still preserves manual labels). */
  force?: boolean;
  /** Specific item ids (ignores unlabeled filter when set). */
  itemIds?: string[];
};

/** Backfill auto-labels for items not yet labeled (or forced / explicit ids). */
export async function autoLabelBackfill(
  options: BackfillOptions = {},
): Promise<AutoLabelRunResult> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  if (options.itemIds?.length) {
    return autoLabelItems(options.itemIds.slice(0, limit));
  }

  const where = options.force ? {} : { autoLabeledAt: null };
  const rows = await prisma.item.findMany({
    where,
    orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }],
    take: limit,
    select: { id: true },
  });

  return autoLabelItems(rows.map((r) => r.id));
}
