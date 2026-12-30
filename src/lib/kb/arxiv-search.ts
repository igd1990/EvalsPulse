import { fetchArxivApi } from "@/lib/sources/arxiv-gate";

export type ArxivCandidate = {
  arxivId: string;
  title: string;
  abstract: string;
  authors: string[];
  publishedAt: Date | null;
  version: string | null;
  primaryUrl: string;
  licenseUrl: string | null;
  sourcePermission: "open" | "restricted" | "unknown";
};

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function textBetween(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i");
  const m = xml.match(re);
  return decodeXml((m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
}

export function permissionFromLicense(licenseUrl: string | null): ArxivCandidate["sourcePermission"] {
  if (!licenseUrl) return "unknown";
  if (/creativecommons\.org\/licenses\//i.test(licenseUrl) || /creativecommons\.org\/publicdomain\//i.test(licenseUrl)) {
    return "open";
  }
  return "restricted";
}

export function parseArxivEntries(xml: string): ArxivCandidate[] {
  const entries = xml.split("<entry>").slice(1);
  const papers: ArxivCandidate[] = [];
  for (const raw of entries) {
    const entry = raw.split("</entry>")[0] ?? raw;
    const idUrl = textBetween(entry, "id");
    const absMatch = idUrl.match(/arxiv\.org\/abs\/([0-9.]+)(v\d+)?/i);
    const arxivId = absMatch?.[1];
    if (!arxivId) continue;
    const licenseUrl =
      entry.match(/<arxiv:license[^>]*href="([^"]+)"/i)?.[1] ??
      entry.match(/<link[^>]*title="license"[^>]*href="([^"]+)"/i)?.[1] ??
      null;
    const publishedRaw = textBetween(entry, "published");
    papers.push({
      arxivId,
      title: textBetween(entry, "title") || arxivId,
      abstract: textBetween(entry, "summary"),
      authors: Array.from(entry.matchAll(/<name>([^<]+)<\/name>/g)).map((m) => decodeXml(m[1].trim())),
      publishedAt: publishedRaw ? new Date(publishedRaw) : null,
      version: absMatch?.[2] ?? null,
      primaryUrl: `https://arxiv.org/abs/${arxivId}`,
      licenseUrl,
      sourcePermission: permissionFromLicense(licenseUrl),
    });
  }
  return papers;
}

const STOP = new Set([
  "have",
  "what",
  "should",
  "know",
  "does",
  "response",
  "discuss",
  "about",
  "with",
  "from",
  "that",
  "this",
  "when",
  "were",
  "been",
  "will",
  "your",
  "into",
  "than",
  "then",
  "them",
  "they",
  "their",
]);

export function buildGapSearchQuery(
  query: string,
  gapQuestions: string[],
  decompositionTerms: string[] = [],
): string {
  const terms = `${query} ${gapQuestions.join(" ")} ${decompositionTerms.join(" ")}`
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((term) => term.length > 3 && !STOP.has(term));
  const unique = [...new Set(terms)].slice(0, 6);
  const topical = unique.length ? unique.map((term) => `all:${term}`).join(" OR ") : "all:evaluation";
  const domain = /\b(health\s*care|healthcare|clinical|medical)\b/i.test(query)
    ? "(all:healthcare OR all:clinical OR all:medical)"
    : null;
  const evals = "(all:evaluation OR all:evaluator OR all:benchmark)";
  return [domain, evals, `(${topical})`, "(cat:cs.CL OR cat:cs.AI OR cat:cs.LG)"]
    .filter(Boolean)
    .join(" AND ");
}

export async function searchArxivAbstracts(
  searchQuery: string,
  options: { maxResults?: number; deadlineAt?: number } = {},
): Promise<ArxivCandidate[]> {
  if (options.deadlineAt && Date.now() >= options.deadlineAt) return [];
  const maxResults = Math.min(20, Math.max(1, options.maxResults ?? 20));
  const url =
    "https://export.arxiv.org/api/query?search_query=" +
    encodeURIComponent(searchQuery) +
    `&start=0&max_results=${maxResults}&sortBy=relevance&sortOrder=descending`;
  const res = await fetchArxivApi(url, "EvalsPulse/0.1 (local; adaptive retrieval)");
  if (!res.ok) {
    throw new Error(`arXiv search ${res.status}`);
  }
  return parseArxivEntries(await res.text());
}
