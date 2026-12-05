import Parser from "rss-parser";
import { isEvalsRelevant } from "@/lib/relevance";
import {
  canonicalizeUrl,
  type NormalizedItem,
  type SourceAdapter,
} from "@/lib/sources/types";
import { SUMMARY_STORE_MAX } from "@/lib/text-limits";

const FEED_URL =
  "https://news.google.com/rss/search?q=" +
  encodeURIComponent(
    '("AI evaluation" OR "LLM benchmark" OR "language model evaluation" OR MMLU OR "HELM benchmark" OR "AI leaderboard" OR "model evaluation") when:7d',
  ) +
  "&hl=en-US&gl=US&ceid=US:en";

const parser = new Parser({
  timeout: 20000,
  headers: { "User-Agent": "EvalsPulse/0.1 (local; research feed)" },
});

function googleNewsExternalId(link: string, guid?: string): string {
  if (guid && guid.trim()) return guid.trim();
  return canonicalizeUrl(link);
}

export const googleNewsAdapter: SourceAdapter = {
  sourceId: "google-news",
  name: "Google News",
  kind: "rss",
  async fetchNew() {
    const feed = await parser.parseURL(FEED_URL);
    const items: NormalizedItem[] = [];

    for (const entry of feed.items ?? []) {
      const title = (entry.title ?? "").replace(/\s+/g, " ").trim();
      const link = (entry.link ?? "").trim();
      if (!title || !link) continue;

      const summary = (
        entry.contentSnippet ??
        entry.content ??
        entry.summary ??
        ""
      )
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, SUMMARY_STORE_MAX);

      if (
        !isEvalsRelevant({
          title,
          summary,
          tags: ["web", "news"],
        })
      ) {
        continue;
      }

      const publishedAt = entry.isoDate
        ? new Date(entry.isoDate)
        : entry.pubDate
          ? new Date(entry.pubDate)
          : null;

      items.push({
        externalId: googleNewsExternalId(link, entry.guid),
        title,
        url: canonicalizeUrl(link),
        summary,
        publishedAt:
          publishedAt && !Number.isNaN(publishedAt.getTime())
            ? publishedAt
            : null,
        tags: ["web", "news"],
      });
    }

    return items;
  },
};
