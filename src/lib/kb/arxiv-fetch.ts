import { fetchArxivApi } from "@/lib/sources/arxiv-gate";
import { permissionFromLicense } from "@/lib/kb/arxiv-search";

export type ArxivSection = {
  sectionPath: string;
  text: string;
};

export type ArxivPaperPayload = {
  arxivId: string;
  title: string;
  abstract: string;
  authors: string[];
  publishedAt: Date | null;
  version: string | null;
  primaryUrl: string;
  pdfUrl: string;
  htmlUrl: string;
  fullText: string | null;
  sections: ArxivSection[];
  contentLevel: "abstract_only" | "partial" | "full_text";
  extractionQuality: "high" | "medium" | "low";
  extractionNotes: string;
  licenseUrl: string | null;
  sourcePermission: "open" | "restricted" | "unknown";
};

function textBetween(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i");
  const m = xml.match(re);
  return (m?.[1] ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Fetch metadata + abstract from arXiv Atom API; optionally try ar5iv HTML body. */
export async function fetchArxivPaper(
  arxivId: string,
  options: { preferFullText?: boolean } = {},
): Promise<ArxivPaperPayload> {
  const id = arxivId.replace(/v\d+$/i, "");
  let res: Response | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    res = await fetchArxivApi(
      `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`,
      "EvalsPulse/0.1 (local; research KB)",
    );
    if (res.ok) break;
    if (res.status !== 429 && res.status !== 503) {
      throw new Error(`arXiv API ${res.status} for ${id}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt));
  }
  if (!res?.ok) {
    throw new Error(`arXiv API ${res?.status ?? "unknown"} for ${id}`);
  }
  const xml = await res.text();
  const entry = xml.split("<entry>")[1]?.split("</entry>")[0];
  if (!entry) {
    throw new Error(`arXiv entry missing for ${id}`);
  }

  const title = decodeXml(textBetween(entry, "title"));
  const abstract = decodeXml(textBetween(entry, "summary"));
  const publishedRaw = textBetween(entry, "published");
  const authors = Array.from(entry.matchAll(/<name>([^<]+)<\/name>/g)).map((m) =>
    decodeXml(m[1].trim()),
  );
  const idUrl = textBetween(entry, "id");
  const versionMatch = idUrl.match(/v(\d+)\s*$/i);
  const version = versionMatch ? `v${versionMatch[1]}` : null;
  const licenseUrl =
    entry.match(/<arxiv:license[^>]*href="([^"]+)"/i)?.[1] ??
    entry.match(/<link[^>]*title="license"[^>]*href="([^"]+)"/i)?.[1] ??
    null;

  let fullText: string | null = null;
  let sections: ArxivSection[] = [];
  let contentLevel: ArxivPaperPayload["contentLevel"] = "abstract_only";
  let extractionQuality: ArxivPaperPayload["extractionQuality"] = abstract
    ? "high"
    : "low";
  let extractionNotes = "abstract from arXiv Atom API";

  if (options.preferFullText) {
    try {
      const htmlRes = await fetch(`https://ar5iv.labs.arxiv.org/html/${id}`, {
        headers: { "User-Agent": "EvalsPulse/0.1 (local; research KB)" },
        redirect: "follow",
      });
      if (htmlRes.ok) {
        const html = await htmlRes.text();
        sections = extractHtmlSections(html);
        const body = sections.map((section) => section.text).join("\n\n") || stripHtmlToText(html);
        // Keep a bounded body for SQLite MVP (skip nav/noise; cap size).
        if (body.length > abstract.length + 400) {
          fullText = body.slice(0, 120_000);
          contentLevel = fullText.length >= 8_000 ? "full_text" : "partial";
          extractionQuality = sections.length > 1 ? "high" : "medium";
          extractionNotes = sections.length
            ? "ar5iv HTML section extract + abstract"
            : "ar5iv HTML text extract + abstract";
        }
      } else {
        extractionNotes += `; ar5iv HTML ${htmlRes.status}`;
      }
    } catch (err) {
      extractionNotes += `; ar5iv fetch failed: ${
        err instanceof Error ? err.message : String(err)
      }`;
    }
  }

  return {
    arxivId: id,
    title: title || id,
    abstract,
    authors,
    publishedAt: publishedRaw ? new Date(publishedRaw) : null,
    version,
    primaryUrl: `https://arxiv.org/abs/${id}`,
    pdfUrl: `https://arxiv.org/pdf/${id}.pdf`,
    htmlUrl: `https://ar5iv.labs.arxiv.org/html/${id}`,
    fullText,
    sections,
    contentLevel,
    extractionQuality,
    extractionNotes,
    licenseUrl,
    sourcePermission: permissionFromLicense(licenseUrl),
  };
}

function extractHtmlSections(html: string): ArxivSection[] {
  let text = html;
  text = text.replace(/<script[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, " ");
  const article = text.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? text;
  const parts = article.split(/<h([1-3])[^>]*>/i);
  const sections: ArxivSection[] = [];
  if (parts.length <= 1) {
    const body = stripHtmlToText(article);
    return body ? [{ sectionPath: "full_text", text: body.slice(0, 120_000) }] : [];
  }
  for (let i = 1; i < parts.length; i += 2) {
    const chunk = parts[i + 1] ?? "";
    const headingHtml = chunk.split(/<\/h[1-3]>/i)[0] ?? "";
    const bodyHtml = chunk.replace(/^[\s\S]*?<\/h[1-3]>/i, "");
    const heading = stripHtmlToText(headingHtml).replace(/\s+/g, " ").trim();
    const body = stripHtmlToText(bodyHtml);
    if (!heading && !body) continue;
    if (/^(references|acknowledg|appendix|bibliography)/i.test(heading)) continue;
    sections.push({
      sectionPath: heading || `section-${sections.length + 1}`,
      text: body.slice(0, 20_000),
    });
  }
  return sections.filter((section) => section.text.length > 40);
}

function stripHtmlToText(html: string): string {
  let text = html;
  // Drop script/style/nav-ish blocks
  text = text.replace(/<script[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<header[\s\S]*?<\/header>/gi, " ");
  text = text.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
  text = text.replace(/<footer[\s\S]*?<\/footer>/gi, " ");
  // Prefer article if present
  const article = text.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? text;
  return article
    .replace(/<\/(p|div|h[1-6]|li|tr|section)>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
