export type ArxivSection = {
  sectionPath: string;
  text: string;
};

export type ExtractionStatus = "FULL_TEXT_EXTRACTED" | "PARTIAL" | "ABSTRACT_ONLY";

export type ArxivFetchTrace = {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  documentType: "html" | "pdf" | "abstract" | "none";
  parser: "arxiv-ltx-html" | "arxiv-html" | "pdf-text" | "atom-api";
  extractedCharCount: number;
  scientificSectionsDetected: string[];
  metadataSectionsRejected: string[];
  validPassageCount: number;
  methodsAvailable: boolean;
  resultsAvailable: boolean;
  tableCount: number;
  fallbackReason: string | null;
  status: ExtractionStatus;
};

export type SectionExtractionResult = {
  scientific: ArxivSection[];
  rejected: string[];
  tableCount: number;
};

const CATALOGUE_HEADING =
  /^(?:submission history|access paper|additional features|current browse context|references?\s*&\s*citations|bibtex formatted citation|bookmark|bibliographic and citation tools|code,\s*data and media|demos|recommenders and search tools|arxivlabs|download\s*pdf|view\s*pdf|other formats|full-text links|other formats?\s*$)/i;

const CATALOGUE_HEADING_LOOSE =
  /\b(submission history|access paper|bibliographic and citation tools|additional features)\b/i;

const SUBJECT_CLASS_HEADING = /^[a-z][\w\s,&>-]+>\s*[\w\s,&>-]+$/i;

const SCIENTIFIC_HEADING =
  /\b(introduction|background|related work|method|methods|methodology|approach|experiment|experiments|experimental|evaluation|results?|discussion|conclusion|analysis|findings|ablation|dataset|setup|protocol|framework|model)\b/i;

const SKIP_TAIL_SECTION = /^(references|acknowledg|appendix|bibliography)/i;

const METHODS_SECTION = /\b(method|methods|methodology|experiment|experimental|evaluation|protocol|setup)\b/i;
const RESULTS_SECTION = /\b(result|results|finding|findings|analysis)\b/i;

const CATALOGUE_CHUNK_MARKERS = [
  "Submission history",
  "Access Paper:",
  "Bibliographic and Citation Tools",
  "Download PDF",
  "View PDF",
  "Other formats",
  "Current browse context",
];

export function isAbsLandingUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    return /\/abs\/\d{4}\.\d{4,5}/i.test(path);
  } catch {
    return /\/abs\//i.test(url);
  }
}

export function isHtmlPaperUrl(url: string): boolean {
  try {
    return /\/html\/\d{4}\.\d{4,5}/i.test(new URL(url).pathname);
  } catch {
    return /\/html\//i.test(url);
  }
}

export function isCatalogueHeading(heading: string): boolean {
  const normalized = heading.replace(/\s+/g, " ").trim();
  if (!normalized) return true;
  if (CATALOGUE_HEADING.test(normalized)) return true;
  if (SUBJECT_CLASS_HEADING.test(normalized) && !SCIENTIFIC_HEADING.test(normalized)) return true;
  if (/^Computer Science\s*>/i.test(normalized)) return true;
  return false;
}

export function htmlContainsCatalogueMarkers(html: string): boolean {
  if (CATALOGUE_HEADING_LOOSE.test(html)) {
    const headingMatches = html.match(/<h[1-3][^>]*>[\s\S]*?<\/h[1-3]>/gi) ?? [];
    for (const block of headingMatches) {
      const text = stripInlineHtml(block);
      if (CATALOGUE_HEADING_LOOSE.test(text)) return true;
    }
  }
  return false;
}

export function hasScientificStructure(html: string): boolean {
  if (/ltx_page_content/i.test(html)) return true;
  const headings = collectRawHeadings(html);
  return headings.some(
    (heading) => !isCatalogueHeading(heading) && SCIENTIFIC_HEADING.test(heading),
  );
}

export function validateHtmlFullText(html: string, finalUrl: string): boolean {
  if (isAbsLandingUrl(finalUrl)) return false;
  if (!isHtmlPaperUrl(finalUrl) && !/ltx_page_content/i.test(html)) return false;
  if (htmlContainsCatalogueMarkers(html) && !/ltx_page_content/i.test(html)) return false;
  return hasScientificStructure(html);
}

export function extractScientificSectionsFromHtml(html: string): SectionExtractionResult {
  const rejected: string[] = [];
  let tableCount = 0;
  const scoped =
    html.match(/<div[^>]*class="[^"]*ltx_page_content[^"]*"[^>]*>([\s\S]*)<\/div>\s*(?:<nav|$)/i)?.[1] ??
    html.match(/<article[\s\S]*?<\/article>/i)?.[0] ??
    html;

  tableCount = (scoped.match(/<table\b/gi) ?? []).length;

  const parts = scoped.split(/<h([23])[^>]*>/i);
  const sections: ArxivSection[] = [];

  if (parts.length <= 1) {
    const body = stripHtmlToText(scoped);
    if (body.length > 80 && SCIENTIFIC_HEADING.test(body.slice(0, 2000))) {
      sections.push({ sectionPath: "full_text", text: body.slice(0, 120_000) });
    }
    return { scientific: gateScientificSections(sections, rejected), rejected, tableCount };
  }

  for (let i = 1; i < parts.length; i += 2) {
    const chunk = parts[i + 1] ?? "";
    const headingHtml = chunk.split(/<\/h[23]>/i)[0] ?? "";
    const bodyHtml = chunk.replace(/^[\s\S]*?<\/h[23]>/i, "");
    const heading = stripHtmlToText(headingHtml).replace(/\s+/g, " ").trim();
  if (!heading && !bodyHtml.trim()) continue;
    if (isCatalogueHeading(heading)) {
      if (heading) rejected.push(heading);
      continue;
    }
    if (SKIP_TAIL_SECTION.test(heading)) continue;
    const body = stripHtmlToText(bodyHtml);
    if (body.length < 40 && !heading) continue;
    const sectionPath = heading || `section-${sections.length + 1}`;
    if (!heading && sections.length === 0) continue;
    sections.push({
      sectionPath,
      text: body.slice(0, 20_000),
    });
  }

  return {
    scientific: gateScientificSections(sections, rejected),
    rejected,
    tableCount,
  };
}

export function gateScientificSections(
  sections: ArxivSection[],
  rejected: string[] = [],
): ArxivSection[] {
  const scientific: ArxivSection[] = [];
  for (const section of sections) {
    if (isCatalogueHeading(section.sectionPath)) {
      rejected.push(section.sectionPath);
      continue;
    }
    if (CATALOGUE_CHUNK_MARKERS.some((marker) => section.text.includes(marker))) {
      rejected.push(section.sectionPath);
      continue;
    }
    scientific.push(section);
  }
  return scientific;
}

export function extractSectionsFromPlainText(text: string): SectionExtractionResult {
  const rejected: string[] = [];
  const lines = text.split(/\n/);
  const sections: ArxivSection[] = [];
  let currentHeading = "";
  let currentBody: string[] = [];

  const flush = () => {
    const body = currentBody.join("\n").trim();
    if (currentHeading && body.length > 40 && !isCatalogueHeading(currentHeading)) {
      if (!SKIP_TAIL_SECTION.test(currentHeading)) {
        sections.push({ sectionPath: currentHeading, text: body.slice(0, 20_000) });
      }
    }
    currentBody = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const sectionMatch = trimmed.match(/^(?:\d+\.?\s+)?([A-Z][A-Za-z0-9 \-]{2,60})$/);
    if (
      trimmed.length < 80 &&
      sectionMatch &&
      SCIENTIFIC_HEADING.test(sectionMatch[1])
    ) {
      flush();
      currentHeading = sectionMatch[1].replace(/\s+/g, " ").trim();
      continue;
    }
    currentBody.push(line);
  }
  flush();

  if (sections.length === 0 && text.trim().length > 800) {
    sections.push({ sectionPath: "full_text", text: text.slice(0, 120_000) });
  }

  return { scientific: gateScientificSections(sections, rejected), rejected, tableCount: 0 };
}

export function computeExtractionStatus(
  scientificSections: ArxivSection[],
  abstractLength: number,
): ExtractionStatus {
  const chars = scientificSections.reduce((sum, section) => sum + section.text.length, 0);
  if (scientificSections.length === 0 || chars < abstractLength + 200) return "ABSTRACT_ONLY";
  if (chars >= 8_000 || scientificSections.length >= 4) return "FULL_TEXT_EXTRACTED";
  return "PARTIAL";
}

export function sectionSignals(sections: ArxivSection[]): {
  methodsAvailable: boolean;
  resultsAvailable: boolean;
} {
  const paths = sections.map((section) => section.sectionPath);
  return {
    methodsAvailable: paths.some((path) => METHODS_SECTION.test(path)),
    resultsAvailable: paths.some((path) => RESULTS_SECTION.test(path)),
  };
}

export function buildFetchTrace(input: {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  documentType: ArxivFetchTrace["documentType"];
  parser: ArxivFetchTrace["parser"];
  scientific: ArxivSection[];
  rejected: string[];
  tableCount: number;
  abstractLength: number;
  fallbackReason: string | null;
}): ArxivFetchTrace {
  const { methodsAvailable, resultsAvailable } = sectionSignals(input.scientific);
  const extractedCharCount = input.scientific.reduce((sum, s) => sum + s.text.length, 0);
  const status = computeExtractionStatus(input.scientific, input.abstractLength);
  return {
    requestedUrl: input.requestedUrl,
    finalUrl: input.finalUrl,
    httpStatus: input.httpStatus,
    documentType: input.documentType,
    parser: input.parser,
    extractedCharCount,
    scientificSectionsDetected: input.scientific.map((s) => s.sectionPath),
    metadataSectionsRejected: input.rejected,
    validPassageCount: input.scientific.length + (input.abstractLength > 0 ? 1 : 0),
    methodsAvailable,
    resultsAvailable,
    tableCount: input.tableCount,
    fallbackReason: input.fallbackReason,
    status,
  };
}

export function deriveFetchResult(
  trace: ArxivFetchTrace | undefined,
  scientificSections: ArxivSection[],
  hasAbstract: boolean,
): "html" | "pdf" | "abstract" | "unavailable" {
  if (scientificSections.length === 0) {
    return hasAbstract ? "abstract" : "unavailable";
  }
  if (trace?.documentType === "pdf") return "pdf";
  if (trace?.documentType === "html" && trace.status !== "ABSTRACT_ONLY") return "html";
  return hasAbstract ? "abstract" : "unavailable";
}

export function textContainsCatalogueMarkers(text: string): boolean {
  return CATALOGUE_CHUNK_MARKERS.some((marker) => text.includes(marker));
}

export function extractionNotesIndicateAr5iv(notes: string | null | undefined): boolean {
  return Boolean(notes && /\bar5iv\b/i.test(notes));
}

function collectRawHeadings(html: string): string[] {
  const headings: string[] = [];
  const re = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const text = stripHtmlToText(match[1]).replace(/\s+/g, " ").trim();
    if (text) headings.push(text);
  }
  return headings;
}

function stripInlineHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function stripHtmlToText(html: string): string {
  let text = html;
  text = text.replace(/<script[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<header[\s\S]*?<\/header>/gi, " ");
  text = text.replace(/<nav[\s\S]*?<\/nav>/gi, " ");
  text = text.replace(/<footer[\s\S]*?<\/footer>/gi, " ");
  return text
    .replace(/<\/(p|div|h[1-6]|li|tr|td|th|section|table)>/gi, "\n\n")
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