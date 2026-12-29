import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { ArxivCandidate } from "@/lib/kb/arxiv-search";
import type { ArxivPaperPayload } from "@/lib/kb/arxiv-fetch";
import { gateScientificSections, textContainsCatalogueMarkers } from "@/lib/kb/arxiv-extract";

const PREFERRED_SECTION =
  /\b(method|methods|experiment|experiments|result|results|evaluation|table|analysis|finding|findings)\b/i;

export type PassageSelection = {
  hits: EvidenceHit[];
  availableSections: string[];
  extractedSections: string[];
  selectedSections: string[];
  truncated: boolean;
  fetchResult: "abstract" | "html" | "pdf" | "unavailable";
};

export function selectCandidatePassages(
  candidate: ArxivCandidate,
  payload?: ArxivPaperPayload,
): PassageSelection {
  const gatedSections =
    payload?.sections?.length
      ? gateScientificSections([...payload.sections]).filter(
          (section) => !textContainsCatalogueMarkers(section.text),
        )
      : [];
  const availableSections = gatedSections.map((section) => section.sectionPath);
  const ranked = [...gatedSections].sort((left, right) => {
    const leftScore = PREFERRED_SECTION.test(left.sectionPath) ? 1 : 0;
    const rightScore = PREFERRED_SECTION.test(right.sectionPath) ? 1 : 0;
    return rightScore - leftScore;
  });
  const chosen = ranked.slice(0, 4);
  const passages: Array<{ sectionPath: string; text: string; truncated: boolean }> = [];
  if (candidate.abstract) {
    passages.push({ sectionPath: "abstract", text: candidate.abstract, truncated: false });
  }
  if (chosen.length) {
    for (const section of chosen) {
      passages.push({
        sectionPath: section.sectionPath,
        text: section.text.slice(0, 1800),
        truncated: section.text.length > 1800,
      });
    }
  } else if (payload?.fullText && gatedSections.length === 0 && payload.fetchResult !== "abstract") {
    passages.push({
      sectionPath: "full_text",
      text: payload.fullText.slice(0, 1800),
      truncated: payload.fullText.length > 1800,
    });
  }
  const hits = passages.map((passage, index) => ({
    chunkId: `live:${candidate.arxivId}:${index}`,
    documentId: `live:${candidate.arxivId}`,
    chunkIndex: index,
    sectionPath: passage.sectionPath,
    text: passage.text,
    score: 80 - index,
    lexicalScore: 10 - index,
    vectorScore: 0,
    title: candidate.title,
    arxivId: candidate.arxivId,
    primaryUrl: candidate.primaryUrl,
    year: candidate.publishedAt ? candidate.publishedAt.getUTCFullYear() : null,
    paperVersion: candidate.version,
    citationKey: `arXiv:${candidate.arxivId}#${passage.sectionPath}-${index}`,
  }));
  return {
    hits,
    availableSections,
    extractedSections: chosen.map((section) => section.sectionPath),
    selectedSections: passages.map((passage) => passage.sectionPath),
    truncated: passages.some((passage) => passage.truncated),
    fetchResult:
      payload?.fetchResult ??
      (gatedSections.length
        ? "html"
        : candidate.abstract
          ? "abstract"
          : "unavailable"),
  };
}