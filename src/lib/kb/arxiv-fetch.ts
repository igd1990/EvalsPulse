import { fetchArxivApi } from "@/lib/sources/arxiv-gate";
import { permissionFromLicense } from "@/lib/kb/arxiv-search";
import {
  type ArxivFetchTrace,
  type ArxivSection,
  buildFetchTrace,
  computeExtractionStatus,
  extractScientificSectionsFromHtml,
  extractSectionsFromPlainText,
  validateHtmlFullText,
} from "@/lib/kb/arxiv-extract";
import type { PaperBlock } from "@/lib/kb/paper-blocks";

export type { ArxivSection, ArxivFetchTrace };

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
  blocks?: PaperBlock[];
  contentLevel: "abstract_only" | "partial" | "full_text";
  extractionQuality: "high" | "medium" | "low";
  extractionNotes: string;
  licenseUrl: string | null;
  sourcePermission: "open" | "restricted" | "unknown";
  fetchResult: "html" | "pdf" | "abstract" | "unavailable";
  extractionTrace?: ArxivFetchTrace;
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

async function extractPdfText(buffer: Buffer): Promise<string> {
  const pdfParse = (await import("pdf-parse")).default as (data: Buffer) => Promise<{ text: string }>;
  const parsed = await pdfParse(buffer);
  return parsed.text ?? "";
}

/** Fetch metadata + abstract from arXiv Atom API; optionally arxiv.org HTML or PDF body. */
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

  const htmlUrl = `https://arxiv.org/html/${id}`;
  const pdfUrl = `https://arxiv.org/pdf/${id}.pdf`;

  let fullText: string | null = null;
  let sections: ArxivSection[] = [];
  let blocks: PaperBlock[] = [];
  let extractionTrace: ArxivFetchTrace | undefined;
  let fetchResult: ArxivPaperPayload["fetchResult"] = abstract ? "abstract" : "unavailable";
  let contentLevel: ArxivPaperPayload["contentLevel"] = "abstract_only";
  let extractionQuality: ArxivPaperPayload["extractionQuality"] = abstract ? "high" : "low";
  let extractionNotes = "abstract from arXiv Atom API";

  if (options.preferFullText) {
    let fallbackReason: string | null = null;
    let rejected: string[] = [];
    let tableCount = 0;
    const requestedUrl = htmlUrl;

    try {
      const htmlRes = await fetch(requestedUrl, {
        headers: { "User-Agent": "EvalsPulse/0.1 (local; research KB)" },
        redirect: "follow",
      });
      const finalUrl = htmlRes.url;
      const html = htmlRes.ok ? await htmlRes.text() : "";

      if (!htmlRes.ok) {
        fallbackReason = `arxiv HTML HTTP ${htmlRes.status}`;
      } else if (!validateHtmlFullText(html, finalUrl)) {
        fallbackReason = finalUrl.includes("/abs/")
          ? "redirected to abstract landing page"
          : "HTML lacked scientific structure or contained catalogue markers";
      } else {
        const extracted = extractScientificSectionsFromHtml(html);
        sections = extracted.scientific;
        blocks = extracted.blocks;
        rejected = extracted.rejected;
        tableCount = extracted.tableCount;
        if (sections.length > 0) {
          fullText = sections.map((section) => section.text).join("\n\n").slice(0, 120_000);
          const status = computeExtractionStatus(sections, abstract.length);
          contentLevel =
            status === "FULL_TEXT_EXTRACTED"
              ? "full_text"
              : status === "PARTIAL"
                ? "partial"
                : "abstract_only";
          extractionQuality = sections.length > 2 ? "high" : "medium";
          extractionNotes = `arxiv.org HTML section extract (${sections.length} sections)`;
          fetchResult = status !== "ABSTRACT_ONLY" ? "html" : "abstract";
          extractionTrace = buildFetchTrace({
            requestedUrl,
            finalUrl,
            httpStatus: htmlRes.status,
            documentType: "html",
            parser: /ltx_page_content/i.test(html) ? "arxiv-ltx-html" : "arxiv-html",
            scientific: sections,
            rejected,
            tableCount,
            abstractLength: abstract.length,
            fallbackReason: null,
          });
        } else {
          fallbackReason = "HTML parsed but no scientific sections remained after gating";
        }
      }

      if (!sections.length) {
        try {
          const pdfRes = await fetch(pdfUrl, {
            headers: { "User-Agent": "EvalsPulse/0.1 (local; research KB)" },
            redirect: "follow",
          });
          if (pdfRes.ok) {
            const buffer = Buffer.from(await pdfRes.arrayBuffer());
            const pdfText = await extractPdfText(buffer);
            const pdfExtracted = extractSectionsFromPlainText(pdfText);
            sections = pdfExtracted.scientific;
            blocks = pdfExtracted.blocks;
            rejected = [...rejected, ...pdfExtracted.rejected];
            if (sections.length > 0) {
              fullText = sections.map((section) => section.text).join("\n\n").slice(0, 120_000);
              const status = computeExtractionStatus(sections, abstract.length);
              contentLevel =
                status === "FULL_TEXT_EXTRACTED"
                  ? "full_text"
                  : status === "PARTIAL"
                    ? "partial"
                    : "abstract_only";
              extractionQuality = "medium";
              extractionNotes = `arxiv PDF text extract (${sections.length} sections)`;
              fetchResult = status !== "ABSTRACT_ONLY" ? "pdf" : "abstract";
              extractionTrace = buildFetchTrace({
                requestedUrl,
                finalUrl: pdfRes.url,
                httpStatus: pdfRes.status,
                documentType: "pdf",
                parser: "pdf-text",
                scientific: sections,
                rejected,
                tableCount: pdfExtracted.tableCount,
                abstractLength: abstract.length,
                fallbackReason,
              });
            } else if (!fallbackReason) {
              fallbackReason = "PDF text did not yield scientific sections";
            }
          } else if (!fallbackReason) {
            fallbackReason = `PDF HTTP ${pdfRes.status}`;
          }
        } catch (err) {
          if (!fallbackReason) {
            fallbackReason = `PDF fetch failed: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
      }

      if (!sections.length) {
        fullText = null;
        contentLevel = "abstract_only";
        extractionQuality = abstract ? "high" : "low";
        extractionNotes = fallbackReason
          ? `abstract only; full text unavailable (${fallbackReason})`
          : "abstract from arXiv Atom API";
        fetchResult = abstract ? "abstract" : "unavailable";
        extractionTrace = buildFetchTrace({
          requestedUrl,
          finalUrl: htmlRes.url,
          httpStatus: htmlRes.status,
          documentType: "abstract",
          parser: "atom-api",
          scientific: [],
          rejected,
          tableCount: 0,
          abstractLength: abstract.length,
          fallbackReason,
        });
      }
    } catch (err) {
      extractionNotes += `; html fetch failed: ${err instanceof Error ? err.message : String(err)}`;
      fetchResult = abstract ? "abstract" : "unavailable";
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
    pdfUrl,
    htmlUrl,
    fullText,
    sections,
    blocks,
    contentLevel,
    extractionQuality,
    extractionNotes,
    licenseUrl,
    sourcePermission: permissionFromLicense(licenseUrl),
    fetchResult,
    extractionTrace,
  };
}