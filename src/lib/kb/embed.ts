import { createHash } from "crypto";
import { prisma } from "@/lib/db/prisma";
import { createOpenAIClient, getLlmConfig } from "@/lib/llm/openai";
import { tokenize } from "@/lib/kb/tokens";

export const LOCAL_EMBED_MODEL = "local-hash-v1";
export const OPENAI_EMBED_MODEL = "text-embedding-3-small";
const LOCAL_DIM = 128;

export type EmbedVector = number[];

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
  return vec.map((x) => x / norm);
}

/** Deterministic hashed bag-of-words vector so hybrid search works without OpenAI. */
export function hashEmbed(text: string): EmbedVector {
  const vec = new Array<number>(LOCAL_DIM).fill(0);
  for (const term of tokenize(text)) {
    const digest = createHash("sha256").update(term).digest();
    const idx = digest.readUInt16BE(0) % LOCAL_DIM;
    vec[idx] += 1;
  }
  return l2Normalize(vec);
}

export function cosine(a: EmbedVector, b: EmbedVector): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}

export function parseEmbedding(json: string | null | undefined): EmbedVector | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed.map((x) => Number(x));
  } catch {
    return null;
  }
}

export async function embedTexts(
  texts: string[],
): Promise<{ model: string; vectors: EmbedVector[] }> {
  const config = getLlmConfig();
  if (!config) {
    return { model: LOCAL_EMBED_MODEL, vectors: texts.map(hashEmbed) };
  }
  const client = createOpenAIClient(config);
  const res = await client.embeddings.create({
    model: OPENAI_EMBED_MODEL,
    input: texts,
  });
  const vectors = res.data
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((row) => l2Normalize(row.embedding));
  return { model: OPENAI_EMBED_MODEL, vectors };
}

export async function embedQuery(query: string, model: string): Promise<EmbedVector> {
  if (model === LOCAL_EMBED_MODEL || !getLlmConfig()) return hashEmbed(query);
  const { vectors } = await embedTexts([query]);
  return vectors[0] ?? hashEmbed(query);
}

export async function embedMissingChunks(options?: {
  batchSize?: number;
  force?: boolean;
}): Promise<{ updated: number; model: string }> {
  const batchSize = options?.batchSize ?? 32;
  const chunks = await prisma.documentChunk.findMany({
    where: options?.force ? undefined : { embeddingJson: null },
    select: { id: true, text: true },
    orderBy: { createdAt: "asc" },
  });
  if (chunks.length === 0) {
    const sample = await prisma.documentChunk.findFirst({
      where: { embeddingModel: { not: null } },
      select: { embeddingModel: true },
    });
    return { updated: 0, model: sample?.embeddingModel ?? LOCAL_EMBED_MODEL };
  }

  let model = LOCAL_EMBED_MODEL;
  let updated = 0;
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const embedded = await embedTexts(batch.map((c) => c.text.slice(0, 8000)));
    model = embedded.model;
    const now = new Date();
    await prisma.$transaction(
      batch.map((chunk, idx) =>
        prisma.documentChunk.update({
          where: { id: chunk.id },
          data: {
            embeddingJson: JSON.stringify(embedded.vectors[idx] ?? hashEmbed(chunk.text)),
            embeddingModel: model,
            embeddedAt: now,
          },
        }),
      ),
    );
    updated += batch.length;
  }
  return { updated, model };
}

export async function embeddingStats() {
  const [chunks, embedded] = await Promise.all([
    prisma.documentChunk.count(),
    prisma.documentChunk.count({ where: { embeddingJson: { not: null } } }),
  ]);
  const sample = await prisma.documentChunk.findFirst({
    where: { embeddingModel: { not: null } },
    select: { embeddingModel: true },
  });
  return { chunks, embedded, embeddingModel: sample?.embeddingModel ?? null };
}
