import { isEvalsRelevant } from "@/lib/relevance";
import { fetchArxivApi } from "@/lib/sources/arxiv-gate";
import {
  canonicalizeUrl,
  type NormalizedItem,
  type SourceAdapter,
} from "@/lib/sources/types";
import { SUMMARY_STORE_MAX } from "@/lib/text-limits";

const ARXIV_API =
  "http://export.arxiv.org/api/query" +
  "?search_query=" +
  encodeURIComponent(
    '(cat:cs.AI OR cat:cs.CL OR cat:cs.LG) AND (ti:evaluat OR ti:benchmark OR abs:evaluat OR abs:benchmark OR ti:leaderboard OR abs:leaderboard OR ti:MMLU OR abs:MMLU OR ti:HELM OR abs:HELM)',
  ) +
  "&start=0&max_results=40&sortBy=submittedDate&sortOrder=descending";

function textOf(el: Element | null): string {
  return (el?.textContent ?? "").trim();
}

function parseAtom(xml: string): NormalizedItem[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const entries = Array.from(doc.getElementsByTagName("entry"));
  const items: NormalizedItem[] = [];

  for (const entry of entries) {
    const idUrl = textOf(entry.getElementsByTagName("id")[0]);
    const title = textOf(entry.getElementsByTagName("title")[0]).replace(
      /\s+/g,
      " ",
    );
    const summary = textOf(entry.getElementsByTagName("summary")[0]).replace(
      /\s+/g,
      " ",
    );
    const published = textOf(entry.getElementsByTagName("published")[0]);
    const categories = Array.from(entry.getElementsByTagName("category")).map(
      (c) => c.getAttribute("term") ?? "",
    );

    const absMatch = idUrl.match(/arxiv\.org\/abs\/([0-9.]+(?:v\d+)?)/i);
    const arxivId = absMatch?.[1] ?? idUrl;
    const absUrl = absMatch
      ? `https://arxiv.org/abs/${absMatch[1].replace(/v\d+$/, "")}`
      : canonicalizeUrl(idUrl);

    if (
      !isEvalsRelevant({
        title,
        summary,
        categories,
        tags: ["arxiv", "papers"],
      })
    ) {
      continue;
    }

    items.push({
      externalId: arxivId.replace(/v\d+$/, ""),
      title,
      url: absUrl,
      summary: summary.slice(0, SUMMARY_STORE_MAX),
      publishedAt: published ? new Date(published) : null,
      tags: ["papers", ...categories.filter(Boolean).slice(0, 4)],
    });
  }

  return items;
}

/** Node-friendly Atom parse without jsdom — regex + light structure. */
function parseAtomNode(xml: string): NormalizedItem[] {
  const entries = xml.split("<entry>").slice(1);
  const items: NormalizedItem[] = [];

  for (const chunk of entries) {
    const entry = chunk.split("</entry>")[0] ?? chunk;
    const idUrl = (entry.match(/<id>([^<]+)<\/id>/)?.[1] ?? "").trim();
    const title = (entry.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const summary = (
      entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? ""
    )
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const published = (
      entry.match(/<published>([^<]+)<\/published>/)?.[1] ?? ""
    ).trim();
    const categories = Array.from(
      entry.matchAll(/<category[^>]*term="([^"]+)"/g),
    ).map((m) => m[1]);

    const absMatch = idUrl.match(/arxiv\.org\/abs\/([0-9.]+(?:v\d+)?)/i);
    const arxivId = absMatch?.[1] ?? idUrl;
    const absUrl = absMatch
      ? `https://arxiv.org/abs/${absMatch[1].replace(/v\d+$/, "")}`
      : canonicalizeUrl(idUrl);

    if (!title || !absUrl) continue;

    if (
      !isEvalsRelevant({
        title,
        summary,
        categories,
        tags: ["arxiv", "papers"],
      })
    ) {
      continue;
    }

    items.push({
      externalId: arxivId.replace(/v\d+$/, ""),
      title,
      url: absUrl,
      summary: summary.slice(0, SUMMARY_STORE_MAX),
      publishedAt: published ? new Date(published) : null,
      tags: ["papers", ...categories.filter(Boolean).slice(0, 4)],
    });
  }

  return items;
}

export const arxivAdapter: SourceAdapter = {
  sourceId: "arxiv",
  name: "arXiv",
  kind: "arxiv",
  async fetchNew() {
    const res = await fetchArxivApi(ARXIV_API, "EvalsPulse/0.1 (local; research feed)");
    if (!res.ok) {
      throw new Error(`arXiv API ${res.status}: ${await res.text()}`);
    }
    const xml = await res.text();
    // Prefer DOMParser when available (unlikely in Node); fall back to light parser.
    if (typeof DOMParser !== "undefined") {
      return parseAtom(xml);
    }
    return parseAtomNode(xml);
  },
};
