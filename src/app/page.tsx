import { FeedApp } from "@/components/FeedApp";
import { queryFeed } from "@/lib/feed";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialItems: Awaited<ReturnType<typeof queryFeed>> = [];
  let initialError: string | null = null;

  try {
    initialItems = await queryFeed({ seen: "unread" });
  } catch (err) {
    initialError =
      err instanceof Error
        ? err.message
        : "Database unavailable — run migrations first.";
  }

  return <FeedApp initialItems={initialItems} initialError={initialError} />;
}
