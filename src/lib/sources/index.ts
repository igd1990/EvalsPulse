import { arxivAdapter } from "@/lib/sources/arxiv";
import { googleNewsAdapter } from "@/lib/sources/google-news";
import type { SourceAdapter } from "@/lib/sources/types";

export const adapters: SourceAdapter[] = [arxivAdapter, googleNewsAdapter];

export function getAdapter(sourceId: string): SourceAdapter | undefined {
  return adapters.find((a) => a.sourceId === sourceId);
}

export type { SourceAdapter, NormalizedItem } from "@/lib/sources/types";
