import { NextRequest, NextResponse } from "next/server";
import {
  queryFeed,
  queryWeeklyHighlights,
  type FeedSeenFilter,
  type FeedSourceFilter,
} from "@/lib/feed";

export const dynamic = "force-dynamic";

function parseLabelIds(searchParams: URLSearchParams): string[] {
  const multi = searchParams.getAll("label").concat(searchParams.getAll("labels"));
  const joined = searchParams.get("labelIds");
  const raw = [...multi];
  if (joined) raw.push(...joined.split(","));
  return [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const source = (searchParams.get("source") ?? "all") as FeedSourceFilter;
  const seen = (searchParams.get("seen") ?? "all") as FeedSeenFilter;
  const q = searchParams.get("q") ?? "";
  const labelIds = parseLabelIds(searchParams);
  const includeHighlights = searchParams.get("highlights") !== "0";

  try {
    const [items, highlights] = await Promise.all([
      queryFeed({ source, seen, q, labelIds }),
      includeHighlights
        ? queryWeeklyHighlights(source)
        : Promise.resolve(null),
    ]);
    return NextResponse.json({ items, highlights });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: message, items: [], highlights: null },
      { status: 500 },
    );
  }
}
