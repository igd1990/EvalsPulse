import { FeedApp } from "@/components/FeedApp";
import { queryFeed, queryWeeklyHighlights } from "@/lib/feed";
import { listLabels } from "@/lib/labels";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialItems: Awaited<ReturnType<typeof queryFeed>> = [];
  let initialLabels: Awaited<ReturnType<typeof listLabels>> = [];
  let initialHighlights: Awaited<ReturnType<typeof queryWeeklyHighlights>> | null =
    null;
  let initialError: string | null = null;

  try {
    [initialItems, initialLabels, initialHighlights] = await Promise.all([
      queryFeed({ seen: "unread" }),
      listLabels(),
      queryWeeklyHighlights("all"),
    ]);
  } catch (err) {
    initialError =
      err instanceof Error
        ? err.message
        : "Database unavailable — run migrations first.";
  }

  return (
    <FeedApp
      initialItems={initialItems}
      initialLabels={initialLabels}
      initialHighlights={initialHighlights}
      initialError={initialError}
    />
  );
}
