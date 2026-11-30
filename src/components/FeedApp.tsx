"use client";

import {
  useCallback,
  useEffect,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import type { FeedItemDTO, FeedSeenFilter, FeedSourceFilter } from "@/lib/feed";
import {
  labelColorOrDefault,
  type LabelDTO,
} from "@/lib/label-utils";
import { relativeTime } from "@/lib/time";

type Props = {
  initialItems: FeedItemDTO[];
  initialLabels?: LabelDTO[];
  initialError?: string | null;
};

export function FeedApp({
  initialItems,
  initialLabels = [],
  initialError,
}: Props) {
  const [items, setItems] = useState(initialItems);
  const [labels, setLabels] = useState(initialLabels);
  const [source, setSource] = useState<FeedSourceFilter>("all");
  const [seen, setSeen] = useState<FeedSeenFilter>("unread");
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState("#0f7a5a");
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [ingestMsg, setIngestMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [refreshing, setRefreshing] = useState(false);
  const [labelBusy, setLabelBusy] = useState(false);
  const [openPickerId, setOpenPickerId] = useState<string | null>(null);

  const load = useCallback(
    async (opts: {
      source: FeedSourceFilter;
      seen: FeedSeenFilter;
      q: string;
      labelIds: string[];
    }) => {
      const params = new URLSearchParams({
        source: opts.source,
        seen: opts.seen,
      });
      if (opts.q.trim()) params.set("q", opts.q.trim());
      for (const id of opts.labelIds) params.append("label", id);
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

  const loadLabels = useCallback(async () => {
    const res = await fetch("/api/labels", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to load labels");
      return;
    }
    setLabels(data.labels as LabelDTO[]);
  }, []);

  useEffect(() => {
    startTransition(() => {
      void load({ source, seen, q, labelIds: selectedLabelIds });
    });
  }, [source, seen, q, selectedLabelIds, load]);

  function toggleLabelFilter(labelId: string) {
    setSelectedLabelIds((prev) =>
      prev.includes(labelId)
        ? prev.filter((id) => id !== labelId)
        : [...prev, labelId],
    );
  }

  async function createLabel(e: FormEvent) {
    e.preventDefault();
    const name = newLabelName.trim();
    if (!name || labelBusy) return;
    setLabelBusy(true);
    try {
      const res = await fetch("/api/labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, color: newLabelColor }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create label");
      setLabels((prev) =>
        [...prev, data.label as LabelDTO].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      setNewLabelName("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create label");
    } finally {
      setLabelBusy(false);
    }
  }

  async function removeLabelDefinition(label: LabelDTO) {
    if (labelBusy) return;
    const ok = window.confirm(
      `Delete label “${label.name}”? It will be removed from all items.`,
    );
    if (!ok) return;
    setLabelBusy(true);
    try {
      const res = await fetch(`/api/labels/${label.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to delete label");
      setLabels((prev) => prev.filter((row) => row.id !== label.id));
      setSelectedLabelIds((prev) => prev.filter((id) => id !== label.id));
      setItems((prev) =>
        prev.map((item) => ({
          ...item,
          labels: item.labels.filter((l) => l.id !== label.id),
        })),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete label");
    } finally {
      setLabelBusy(false);
    }
  }

  async function attachLabelToItem(item: FeedItemDTO, label: LabelDTO) {
    if (item.labels.some((l) => l.id === label.id)) {
      setOpenPickerId(null);
      return;
    }
    setItems((prev) =>
      prev.map((row) =>
        row.id === item.id
          ? {
              ...row,
              labels: [...row.labels, label].sort((a, b) =>
                a.name.localeCompare(b.name),
              ),
            }
          : row,
      ),
    );
    setOpenPickerId(null);
    try {
      const res = await fetch(`/api/items/${item.id}/labels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labelId: label.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to add label");
      // If a label filter is active and this item wouldn't match after… it already has a selected label or none selected.
      if (
        selectedLabelIds.length > 0 &&
        !selectedLabelIds.includes(label.id) &&
        !item.labels.some((l) => selectedLabelIds.includes(l.id))
      ) {
        // Item still wouldn't appear under current filter — leave it; filter reload handles consistency.
      }
    } catch (err) {
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? item : row)),
      );
      setError(err instanceof Error ? err.message : "Failed to add label");
    }
  }

  async function detachLabelFromItem(item: FeedItemDTO, labelId: string) {
    const previous = item;
    setItems((prev) =>
      prev.map((row) =>
        row.id === item.id
          ? { ...row, labels: row.labels.filter((l) => l.id !== labelId) }
          : row,
      ),
    );
    try {
      const res = await fetch(
        `/api/items/${item.id}/labels?labelId=${encodeURIComponent(labelId)}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to remove label");
      if (
        selectedLabelIds.includes(labelId) &&
        !previous.labels.some(
          (l) => l.id !== labelId && selectedLabelIds.includes(l.id),
        )
      ) {
        setItems((prev) => prev.filter((row) => row.id !== item.id));
      }
    } catch (err) {
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? previous : row)),
      );
      setError(err instanceof Error ? err.message : "Failed to remove label");
    }
  }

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
      await Promise.all([
        load({ source, seen, q, labelIds: selectedLabelIds }),
        loadLabels(),
      ]);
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

      <section className="label-panel" aria-label="Labels">
        <div className="label-panel-head">
          <h2 className="label-panel-title">Labels</h2>
          <p className="label-panel-hint">
            Manual only — create labels, tag items, filter the timeline.
          </p>
        </div>
        <div className="chip-group label-filter" aria-label="Filter by label">
          {labels.length === 0 ? (
            <span className="label-empty">No labels yet</span>
          ) : (
            labels.map((label) => {
              const active = selectedLabelIds.includes(label.id);
              const color = labelColorOrDefault(label.color);
              return (
                <button
                  key={label.id}
                  type="button"
                  className={active ? "label-chip active" : "label-chip"}
                  style={{ ["--label-color" as string]: color }}
                  onClick={() => toggleLabelFilter(label.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    void removeLabelDefinition(label);
                  }}
                  title="Click to filter · right-click to delete"
                >
                  <span className="label-swatch" aria-hidden />
                  {label.name}
                </button>
              );
            })
          )}
          {selectedLabelIds.length > 0 ? (
            <button
              type="button"
              className="chip"
              onClick={() => setSelectedLabelIds([])}
            >
              Clear
            </button>
          ) : null}
        </div>
        <form className="label-create" onSubmit={(e) => void createLabel(e)}>
          <input
            type="text"
            placeholder="New label name"
            value={newLabelName}
            onChange={(e) => setNewLabelName(e.target.value)}
            maxLength={48}
            aria-label="New label name"
          />
          <label className="color-picker">
            <span className="sr-only">Label color</span>
            <input
              type="color"
              value={newLabelColor}
              onChange={(e) => setNewLabelColor(e.target.value)}
              aria-label="Label color"
            />
          </label>
          <button
            type="submit"
            className="btn-ghost"
            disabled={labelBusy || !newLabelName.trim()}
          >
            Create
          </button>
        </form>
      </section>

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
              {selectedLabelIds.length > 0
                ? " Or clear the label filter."
                : null}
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
                <div className="row-labels">
                  {item.labels.map((label) => {
                    const color = labelColorOrDefault(label.color);
                    return (
                      <button
                        key={label.id}
                        type="button"
                        className="item-label"
                        style={{ ["--label-color" as string]: color }}
                        onClick={() => void detachLabelFromItem(item, label.id)}
                        title={`Remove “${label.name}”`}
                      >
                        <span className="label-swatch" aria-hidden />
                        {label.name}
                        <span className="item-label-x" aria-hidden>
                          ×
                        </span>
                      </button>
                    );
                  })}
                  <div className="label-picker-wrap">
                    <button
                      type="button"
                      className="btn-ghost label-add"
                      onClick={() =>
                        setOpenPickerId((cur) =>
                          cur === item.id ? null : item.id,
                        )
                      }
                      aria-expanded={openPickerId === item.id}
                    >
                      + Label
                    </button>
                    {openPickerId === item.id ? (
                      <div className="label-picker" role="listbox">
                        {labels.length === 0 ? (
                          <p className="label-picker-empty">
                            Create a label above first.
                          </p>
                        ) : (
                          labels.map((label) => {
                            const attached = item.labels.some(
                              (l) => l.id === label.id,
                            );
                            const color = labelColorOrDefault(label.color);
                            return (
                              <button
                                key={label.id}
                                type="button"
                                role="option"
                                aria-selected={attached}
                                className={
                                  attached
                                    ? "label-picker-option attached"
                                    : "label-picker-option"
                                }
                                style={{
                                  ["--label-color" as string]: color,
                                }}
                                disabled={attached}
                                onClick={() =>
                                  void attachLabelToItem(item, label)
                                }
                              >
                                <span className="label-swatch" aria-hidden />
                                {label.name}
                              </button>
                            );
                          })
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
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
