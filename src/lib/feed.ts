import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@prisma/client";

export type FeedSourceFilter = "all" | "arxiv" | "google-news";
export type FeedSeenFilter = "all" | "unread" | "seen";

export type FeedQuery = {
  source?: FeedSourceFilter;
  seen?: FeedSeenFilter;
  q?: string;
  limit?: number;
};

export type FeedItemDTO = {
  id: string;
  title: string;
  url: string;
  summary: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  sourceId: string;
  sourceName: string;
  sourceKind: string;
  tags: string[];
  seen: boolean;
  seenAt: string | null;
};

export async function queryFeed(query: FeedQuery = {}): Promise<FeedItemDTO[]> {
  const source = query.source ?? "all";
  const seen = query.seen ?? "all";
  const q = (query.q ?? "").trim();
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 200);

  const where: Prisma.ItemWhereInput = {};

  if (source !== "all") {
    where.sourceId = source;
  }

  if (seen === "unread") {
    where.state = { seenAt: null };
  } else if (seen === "seen") {
    where.state = { seenAt: { not: null } };
  }

  if (q) {
    where.OR = [
      { title: { contains: q } },
      { summary: { contains: q } },
      { tags: { contains: q } },
    ];
  }

  const rows = await prisma.item.findMany({
    where,
    include: { source: true, state: true },
    orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }],
    take: limit,
  });

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    url: row.url,
    summary: row.summary,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    fetchedAt: row.fetchedAt.toISOString(),
    sourceId: row.sourceId,
    sourceName: row.source.name,
    sourceKind: row.source.kind,
    tags: safeParseTags(row.tags),
    seen: Boolean(row.state?.seenAt),
    seenAt: row.state?.seenAt?.toISOString() ?? null,
  }));
}

function safeParseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((t) => typeof t === "string")
      : [];
  } catch {
    return [];
  }
}
