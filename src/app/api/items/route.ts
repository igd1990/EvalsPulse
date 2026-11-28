import { NextRequest, NextResponse } from "next/server";
import {
  queryFeed,
  type FeedSeenFilter,
  type FeedSourceFilter,
} from "@/lib/feed";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const source = (searchParams.get("source") ?? "all") as FeedSourceFilter;
  const seen = (searchParams.get("seen") ?? "all") as FeedSeenFilter;
  const q = searchParams.get("q") ?? "";

  try {
    const items = await queryFeed({ source, seen, q });
    return NextResponse.json({ items });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message, items: [] }, { status: 500 });
  }
}
