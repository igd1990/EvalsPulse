import { prisma } from "@/lib/db/prisma";
import { createChatCompletion, createOpenAIClient, getLlmConfig } from "@/lib/llm/openai";

export type SummarizeItemResult = {
  itemId: string;
  status: "summarized" | "skipped" | "error";
  aiSummary?: string;
  error?: string;
};

export type SummarizeRunResult = {
  attempted: number;
  summarized: number;
  skipped: number;
  errors: number;
  skippedReason?: string;
  results: SummarizeItemResult[];
};

function buildSystemPrompt(): string {
  return [
    "You write short blurbs for an AI evaluation news feed.",
    "Return ONLY a JSON object: {\"summary\": string}.",
    "The summary must be 1–2 clear sentences (max ~60 words).",
    "Say what the paper or article is about and why it matters for evals/benchmarks.",
    "No markdown, no quotes around the whole summary, no preamble.",
  ].join("\n");
}

function parseSummary(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("LLM response was not valid JSON");
    parsed = JSON.parse(match[0]);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error('LLM JSON must be an object with a "summary" string');
  }

  const summary = (parsed as { summary?: unknown }).summary;
  if (typeof summary !== "string" || !summary.trim()) {
    throw new Error('LLM JSON must include a non-empty "summary" string');
  }

  return summary.replace(/\s+/g, " ").trim().slice(0, 600);
}

async function generateAiSummary(input: {
  title: string;
  summary: string | null;
  url: string;
}): Promise<string> {
  const config = getLlmConfig();
  if (!config) throw new Error("OPENAI_API_KEY is not set");

  const client = createOpenAIClient(config);
  const userContent = [
    `Title: ${input.title}`,
    `URL: ${input.url}`,
    `Background: ${input.summary?.trim() || "(none)"}`,
  ].join("\n");

  const completion = await createChatCompletion(client, {
    model: config.model,
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: buildSystemPrompt() },
      { role: "user", content: userContent },
    ],
  });

  const content = completion.choices[0]?.message?.content?.trim();
  if (!content) throw new Error("Empty LLM response");
  return parseSummary(content);
}

/**
 * Write a 1–2 sentence AI blurb onto items.
 * Skips when OPENAI_API_KEY is missing (caller should fall back to truncated abstract).
 */
export async function summarizeItems(
  itemIds: string[],
): Promise<SummarizeRunResult> {
  if (!getLlmConfig()) {
    return {
      attempted: 0,
      summarized: 0,
      skipped: itemIds.length,
      errors: 0,
      skippedReason: "OPENAI_API_KEY not set — skipping AI summaries",
      results: itemIds.map((itemId) => ({
        itemId,
        status: "skipped" as const,
        error: "OPENAI_API_KEY not set",
      })),
    };
  }

  const results: SummarizeItemResult[] = [];
  let summarized = 0;
  let skipped = 0;
  let errors = 0;

  for (const itemId of itemIds) {
    const item = await prisma.item.findUnique({ where: { id: itemId } });
    if (!item) {
      skipped += 1;
      results.push({
        itemId,
        status: "skipped",
        error: "Item not found",
      });
      continue;
    }

    if (!item.summary?.trim() && !item.title.trim()) {
      skipped += 1;
      results.push({
        itemId,
        status: "skipped",
        error: "No title/summary to summarize",
      });
      continue;
    }

    try {
      const aiSummary = await generateAiSummary({
        title: item.title,
        summary: item.summary,
        url: item.url,
      });
      await prisma.item.update({
        where: { id: item.id },
        data: { aiSummary, aiSummarizedAt: new Date() },
      });
      summarized += 1;
      results.push({ itemId: item.id, status: "summarized", aiSummary });
    } catch (err) {
      errors += 1;
      results.push({
        itemId: item.id,
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    attempted: itemIds.length,
    summarized,
    skipped,
    errors,
    results,
  };
}

export type SummarizeBackfillOptions = {
  limit?: number;
  force?: boolean;
  itemIds?: string[];
};

/** Backfill AI blurbs for items missing aiSummarizedAt (or forced / explicit ids). */
export async function summarizeBackfill(
  options: SummarizeBackfillOptions = {},
): Promise<SummarizeRunResult> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  if (options.itemIds?.length) {
    return summarizeItems(options.itemIds.slice(0, limit));
  }

  const where = options.force ? {} : { aiSummarizedAt: null };
  const rows = await prisma.item.findMany({
    where,
    orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }],
    take: limit,
    select: { id: true },
  });

  return summarizeItems(rows.map((r) => r.id));
}
