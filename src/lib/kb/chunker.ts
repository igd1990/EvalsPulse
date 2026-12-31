import { createHash } from "crypto";

export const CHUNKER_VERSION = "paragraph-v1";

export type ChunkDraft = {
  chunkIndex: number;
  sectionPath: string;
  text: string;
  tokenCount: number;
  contentHash: string;
  chunkerVersion: string;
};

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.trim().split(/\s+/).length * 1.3));
}

/** Split long text into ~180–320 word chunks on paragraph/sentence boundaries. */
export function chunkText(
  text: string,
  options: { sectionPath?: string; maxWords?: number } = {},
): ChunkDraft[] {
  const sectionPath = options.sectionPath ?? "body";
  const maxWords = options.maxWords ?? 280;
  const cleaned = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!cleaned) return [];

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) =>
      // Table rows are only readable one per line.
      / \| /.test(p) ? p.replace(/[^\S\n]+/g, " ").trim() : p.replace(/\s+/g, " ").trim(),
    )
    .filter(Boolean);

  const units: string[] =
    paragraphs.length > 1
      ? paragraphs
      : cleaned
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  const chunks: ChunkDraft[] = [];
  let buffer = "";

  const flush = () => {
    const textChunk = buffer.trim();
    if (!textChunk) return;
    chunks.push({
      chunkIndex: chunks.length,
      sectionPath,
      text: textChunk,
      tokenCount: estimateTokens(textChunk),
      contentHash: hashText(textChunk),
      chunkerVersion: CHUNKER_VERSION,
    });
    buffer = "";
  };

  for (const unit of units) {
    const next = buffer ? `${buffer}${/\n/.test(buffer) || /\n/.test(unit) ? "\n\n" : " "}${unit}` : unit;
    if (next.split(/\s+/).length > maxWords && buffer) {
      flush();
      buffer = unit;
    } else {
      buffer = next;
    }
  }
  flush();

  // Re-index after possible merges
  return chunks.map((c, i) => ({ ...c, chunkIndex: i }));
}

export function hashDocumentBody(text: string): string {
  return hashText(text.trim());
}
