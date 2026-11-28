"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import type { FeedItemDTO, FeedSeenFilter, FeedSourceFilter } from "@/lib/feed";
import { relativeTime } from "@/lib/time";

type Props = {
  initialItems: FeedItemDTO[];
  initialError?: string | null;
};

export function FeedApp({ initialItems, initialError }: Props) {
  const [items, setItems] = useState(initialItems);
  const [source, setSource] = useState<FeedSourceFilter>("all");
  const [seen, setSeen] = useState<FeedSeenFilter>("unread");
  const [q, setQ] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [ingestMsg, setIngestMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (opts: {
      source: FeedSourceFilter;
      seen: FeedSeenFilter;
      q: string;
    }) => {
      const params = new URLSearchParams({
        source: opts.source,
        seen: opts.seen,
      });
      if (opts.q.trim()) params.set("q", opts.q.trim());
      const res = await fetch(`/api/items?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to load feed");
        return;
      }
      setError(null);
      setItems(data.items as FeedItemDTO[]);
    },
    [],
  );

  useEffect(() => {
    startTransition(() => {
      void load({ source, seen, q });
    });
  }, [source, seen, q, load]);

  async function toggleSeen(item: FeedItemDTO) {
    const nextSeen = !item.seen;
    setItems((prev) =>
      prev.map((row) =>
        row.id === item.id
          ? {
              ...row,
              seen: nextSeen,
              seenAt: nextSeen ? new Date().toISOString() : null,
            }
          : row,
      ),
    );

    try {
      const res = await fetch(`/api/items/${item.id}/seen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seen: nextSeen }),
      });
      if (!res.ok) throw new Error("Failed to update seen state");
      // If filtering unread and we marked seen, drop from list after a beat
      if (seen === "unread" && nextSeen) {
        setItems((prev) => prev.filter((row) => row.id !== item.id));
      }
      if (seen === "seen" && !nextSeen) {
        setItems((prev) => prev.filter((row) => row.id !== item.id));
      }
    } catch (err) {
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? item : row)),
      );
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function refresh() {
    setRefreshing(true);
    setIngestMsg(null);
    try {
      const res = await fetch("/api/ingest", { method: "POST" });
      const data = await res.json();
      if (!data.ok && !data.results) {
        setIngestMsg(data.error ?? "Ingest failed");
      } else {
        const parts = (data.results ?? []).map(
          (r: {
            sourceId: string;
            inserted: number;
            skipped: number;
            error?: string;
          }) =>
            r.error
              ? `${r.sourceId}: error`
              : `${r.sourceId}: +${r.inserted}`,
        );
        setIngestMsg(parts.join(" · ") || "Refresh complete");
      }
      await load({ source, seen, q });
    } catch (err) {
      setIngestMsg(err instanceof Error ? err.message : "Ingest failed");
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="feed-shell">
      <header className="hero">
        <p className="brand">EvalsPulse</p>
        <h1 className="headline">The evaluation signal, in one timeline.</h1>
        <p className="lede">
          Papers and web updates on AI benchmarks — local-first, newest first.
        </p>
        <div className="cta-row">
          <button
            type="button"
            className="btn-primary"
            onClick={() => void refresh()}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing…" : "Refresh sources"}
          </button>
          {ingestMsg ? <span className="ingest-note">{ingestMsg}</span> : null}
        </div>
      </header>

      <div className="filter-bar" role="search">
        <div className="chip-group" aria-label="Source">
          {(
            [
              ["all", "All"],
              ["arxiv", "Papers"],
              ["google-news", "Web"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={source === value ? "chip active" : "chip"}
              onClick={() => setSource(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="chip-group" aria-label="Seen">
          {(
            [
              ["unread", "Unread"],
              ["all", "All"],
              ["seen", "Seen"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={seen === value ? "chip active" : "chip"}
              onClick={() => setSeen(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(searchInput);
          }}
        >
          <input
            type="search"
            placeholder="Search title or snippet…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search feed"
          />
          <button type="submit" className="btn-ghost">
            Search
          </button>
        </form>
      </div>

      {error ? (
        <p className="banner error" role="alert">
          {error}
        </p>
      ) : null}

      <section className="timeline" aria-busy={pending || refreshing}>
        {items.length === 0 ? (
          <div className="empty">
            <p className="empty-title">EvalsPulse is quiet</p>
            <p className="empty-copy">
              Run <code>npm run ingest</code> or hit Refresh sources to pull
              arXiv and Google News.
            </p>
          </div>
        ) : (
          <ul className="timeline-list">
            {items.map((item) => (
              <li
                key={item.id}
                className={item.seen ? "row seen" : "row"}
              >
                <div className="row-meta">
                  <span
                    className={
                      item.sourceId === "arxiv"
                        ? "badge papers"
                        : "badge web"
                    }
                  >
                    {item.sourceId === "arxiv" ? "Papers" : "Web"}
                  </span>
                  <time dateTime={item.publishedAt ?? item.fetchedAt}>
                    {relativeTime(item.publishedAt ?? item.fetchedAt)}
                  </time>
                </div>
                <a
                  className="row-title"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.title}
                </a>
                {item.summary ? (
                  <p className="row-snippet">{item.summary}</p>
                ) : null}
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => void toggleSeen(item)}
                  >
                    {item.seen ? "Mark unread" : "Mark seen"}
                  </button>
                  <a
                    className="out-link"
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open ↗
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
