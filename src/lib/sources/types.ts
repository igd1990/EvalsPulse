export type SourceKind = "arxiv" | "rss";

export type NormalizedItem = {
  externalId: string;
  title: string;
  url: string;
  summary?: string | null;
  publishedAt?: Date | null;
  tags?: string[];
};

export interface SourceAdapter {
  sourceId: string;
  name: string;
  kind: SourceKind;
  /** Fetch candidate items from the remote source (pre-dedupe, pre-store). */
  fetchNew(): Promise<NormalizedItem[]>;
}

export function canonicalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    // Strip common tracking params
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"].forEach(
      (p) => u.searchParams.delete(p),
    );
    let href = u.toString();
    if (href.endsWith("/") && u.pathname !== "/") {
      href = href.slice(0, -1);
    }
    return href;
  } catch {
    return raw.trim();
  }
}
