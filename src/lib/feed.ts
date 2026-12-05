import { prisma } from "@/lib/db/prisma";
import { toLabelDTO, type LabelDTO } from "@/lib/label-utils";
import type { Prisma } from "@prisma/client";
import { startOfWeek, endOfWeek } from "date-fns";

export type FeedSourceFilter = "all" | "arxiv" | "google-news";
export type FeedSeenFilter = "all" | "unread" | "seen";

export type FeedQuery = {
  source?: FeedSourceFilter;
  seen?: FeedSeenFilter;
  q?: string;
  /** When set, return items that have at least one of these label ids. */
  labelIds?: string[];
  limit?: number;
};

export type FeedItemDTO = {
  id: string;
  title: string;
  url: string;
  summary: string | null;
  /** Optional LLM 1–2 sentence blurb; UI falls back to truncated summary. */
  aiSummary: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  sourceId: string;
  sourceName: string;
  sourceKind: string;
  tags: string[];
  labels: LabelDTO[];
  seen: boolean;
  seenAt: string | null;
};

/**
 * Weekly highlights use the **current calendar week (Monday–Sunday)** in the
 * server's local timezone (not a rolling last-7-days window).
 */
export type WeeklyHighlightsDTO = {
  mode: "calendar-week";
  weekStartsOn: 1;
  weekStart: string;
  weekEnd: string;
  totalCount: number;
  picks: FeedItemDTO[];
};

const HIGHLIGHT_PRIORITY_LABELS = [
  "type:benchmark",
  "type:eval-critique",
] as const;

const HIGHLIGHT_PICK_LIMIT = 5;

type ItemRow = Prisma.ItemGetPayload<{
  include: {
    source: true;
    state: true;
    itemLabels: { include: { label: true } };
  };
}>;

function mapItem(row: ItemRow): FeedItemDTO {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    summary: row.summary,
    aiSummary: row.aiSummary,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    fetchedAt: row.fetchedAt.toISOString(),
    sourceId: row.sourceId,
    sourceName: row.source.name,
    sourceKind: row.source.kind,
    tags: safeParseTags(row.tags),
    labels: row.itemLabels
      .map((il) => toLabelDTO(il.label))
      .sort((a, b) => a.name.localeCompare(b.name)),
    seen: Boolean(row.state?.seenAt),
    seenAt: row.state?.seenAt?.toISOString() ?? null,
  };
}

function itemInclude() {
  return {
    source: true,
    state: true,
    itemLabels: { include: { label: true } },
  } as const;
}

export async function queryFeed(query: FeedQuery = {}): Promise<FeedItemDTO[]> {
  const source = query.source ?? "all";
  const seen = query.seen ?? "all";
  const q = (query.q ?? "").trim();
  const labelIds = (query.labelIds ?? []).filter(Boolean);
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
      { aiSummary: { contains: q } },
      { tags: { contains: q } },
    ];
  }

  if (labelIds.length > 0) {
    where.itemLabels = {
      some: { labelId: { in: labelIds } },
    };
  }

  const rows = await prisma.item.findMany({
    where,
    include: itemInclude(),
    orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }],
    take: limit,
  });

  return rows.map(mapItem);
}

function weekBounds(now = new Date()) {
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  return { weekStart, weekEnd };
}

/** Items whose publishedAt (else fetchedAt) falls in the current Mon–Sun week. */
function thisWeekWhere(
  weekStart: Date,
  weekEnd: Date,
  source: FeedSourceFilter = "all",
): Prisma.ItemWhereInput {
  const where: Prisma.ItemWhereInput = {
    OR: [
      { publishedAt: { gte: weekStart, lte: weekEnd } },
      {
        AND: [
          { publishedAt: null },
          { fetchedAt: { gte: weekStart, lte: weekEnd } },
        ],
      },
    ],
  };
  if (source !== "all") {
    where.sourceId = source;
  }
  return where;
}

function highlightScore(item: FeedItemDTO): number {
  const names = new Set(item.labels.map((l) => l.name));
  let score = 0;
  for (const name of HIGHLIGHT_PRIORITY_LABELS) {
    if (names.has(name)) score += 10;
  }
  return score;
}

/**
 * “What’s new this week” — calendar week Mon–Sun (server local TZ).
 * Top picks prefer type:benchmark / type:eval-critique, else newest.
 * Independent of seen/label/search filters so the section keeps one job.
 */
export async function queryWeeklyHighlights(
  source: FeedSourceFilter = "all",
  pickLimit = HIGHLIGHT_PICK_LIMIT,
): Promise<WeeklyHighlightsDTO> {
  const { weekStart, weekEnd } = weekBounds();
  const where = thisWeekWhere(weekStart, weekEnd, source);

  const totalCount = await prisma.item.count({ where });

  const rows = await prisma.item.findMany({
    where,
    include: itemInclude(),
    orderBy: [{ publishedAt: "desc" }, { fetchedAt: "desc" }],
    take: Math.min(Math.max(pickLimit * 8, 20), 80),
  });

  const mapped = rows.map(mapItem);
  const picks = [...mapped]
    .sort((a, b) => {
      const scoreDiff = highlightScore(b) - highlightScore(a);
      if (scoreDiff !== 0) return scoreDiff;
      const aTime = Date.parse(a.publishedAt ?? a.fetchedAt);
      const bTime = Date.parse(b.publishedAt ?? b.fetchedAt);
      return bTime - aTime;
    })
    .slice(0, pickLimit);

  return {
    mode: "calendar-week",
    weekStartsOn: 1,
    weekStart: weekStart.toISOString(),
    weekEnd: weekEnd.toISOString(),
    totalCount,
    picks,
  };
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
