import type { EvidenceHit } from "@/lib/kb/retrieve";
import type { ArxivCandidate } from "@/lib/kb/arxiv-search";
import type { ArxivPaperPayload } from "@/lib/kb/arxiv-fetch";
import { gateScientificSections, textContainsCatalogueMarkers } from "@/lib/kb/arxiv-extract";
import { blocksFromSections, type PaperBlock } from "@/lib/kb/paper-blocks";
import { PASSAGE_CHARS } from "@/lib/kb/passage-limits";
import { tokenize } from "@/lib/kb/tokens";
import {
  classifyTable,
  classifyText,
  fitRank,
  isFinding,
  isResultSection,
  phenomenonFocus,
  splitSentences,
  type PhenomenonAssessment,
  type PhenomenonFit,
  type PhenomenonFocus,
} from "@/lib/research/phenomenon";
import type { QueryProfile } from "@/lib/research/types";

const PREFERRED_SECTION =
  /\b(method|methods|experiment|experiments|result|results|evaluation|table|analysis|finding|findings)\b/i;
const SETUP_SECTION = /\b(method|methods|methodology|experiment|experiments|experimental|setup|data|datasets?|protocol|design|materials)\b/i;
const RESULT_SECTION = /\b(result|results|finding|findings|analysis|ablation|discussion)\b/i;
const LIMITATION_SECTION = /\b(limitations?|threats to validity)\b/i;
const LIMITATION_TEXT = /\b(limitations?|we (?:only|cannot|can not|do not)|cannot (?:say|tell|conclude)|rather than|may not (?:hold|generali[sz]e|transfer))\b/i;
const SETUP_TEXT = /\b(we (?:use|used|assess|assessed|evaluate|evaluated|test|tested|select|selected|collect|draw|sample|sampled|ask|compare|compared)|come from|differ in|were (?:taken|selected|collected)|consist\w* of|dissimilar)\b/i;
const OUTCOME = /\b(accurac\w*|agreement|verdicts?|scores?|bias(?:es)?|consisten\w*|preferences?|prefer\w*|correlation|error|reliab\w+|acc_\w+)\b/i;
const RESULT_TEXT = /\b(we (?:find|found|observe|observed|show)|results? (?:show|indicate)|(?:table|figure|fig\.) ?\d|notably|sensitiv\w+|significant\w*|caus\w+|higher|lower)\b/i;

const MAX_PASSAGES = 8;
const MAX_FINDINGS = 3;
const MAX_TABLES = 2;

export type PassageRole = "abstract" | "finding" | "table" | "setup" | "limitation" | "context";

export type RankedBlock = {
  id: string;
  kind: PaperBlock["kind"];
  label: string | null;
  sectionPath: string;
  score: number;
  phenomenonFit: PhenomenonFit | null;
  reasons: string[];
  selectedAs: PassageRole | null;
};

export type PassageSelection = {
  hits: EvidenceHit[];
  availableSections: string[];
  extractedSections: string[];
  selectedSections: string[];
  truncated: boolean;
  fetchResult: "abstract" | "html" | "pdf" | "unavailable";
  blocks: PaperBlock[];
  ranking: RankedBlock[];
};

type Scored = RankedBlock & { block: PaperBlock; index: number; assessment: PhenomenonAssessment | null };

type Passage = { role: PassageRole; sectionPath: string; text: string; truncated: boolean; assessment: PhenomenonAssessment | null };

function scoreBlocks(blocks: PaperBlock[], title: string, query: string, focus: PhenomenonFocus | null): Scored[] {
  const terms = [...new Set(tokenize([query, ...(focus?.searchTerms ?? [])].join(" ")))];
  const lower = blocks.map((block) => `${block.subheading ?? ""} ${block.text}`.toLowerCase());
  const weights = terms.map((term) => {
    const found = lower.filter((text) => text.includes(term)).length;
    return found ? Math.log(1 + blocks.length / found) : 0;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;

  return blocks.map((block, index) => {
    const reasons: string[] = [];
    let score = 0;
    const add = (points: number, reason: string) => {
      score += points;
      reasons.push(`${reason} ${points > 0 ? "+" : ""}${Number(points.toFixed(1))}`);
    };
    const matched = terms.reduce((sum, term, i) => sum + (lower[index].includes(term) ? weights[i] : 0), 0);
    if (matched) add((10 * matched) / total, "question terms");

    const assessment = !focus
      ? null
      : block.kind === "table"
        ? classifyTable(block, focus)
        : classifyText({ title, sectionPath: block.sectionPath, text: block.text }, focus);
    if (assessment && assessment.fit !== "unrelated") {
      add({ direct: 12, broader: 10, adjacent: 2 }[assessment.fit], `${assessment.fit} fit`);
    }
    if (OUTCOME.test(block.text)) add(2, "measured outcome");
    if (block.kind !== "table" && RESULT_TEXT.test(block.text)) add(2, "result wording");
    if (/\d\.\d|\d%/.test(block.text)) add(1, "numbers");
    if (block.subheading && focus?.exact.test(block.subheading)) add(3, "its heading names it");
    if (RESULT_SECTION.test(block.sectionPath)) add(2, "results section");
    if (!isResultSection(block.sectionPath)) add(-8, "not a results section");
    if (block.verbatim) add(-12, "quoted prompt or example");
    return {
      id: block.id,
      kind: block.kind,
      label: block.label,
      sectionPath: block.sectionPath,
      score: Number(score.toFixed(2)),
      phenomenonFit: assessment?.fit ?? null,
      reasons: assessment ? [...reasons, assessment.reason] : reasons,
      selectedAs: null,
      block,
      index,
      assessment,
    };
  });
}

function referenced(text: string, kind: "Figure" | "Table"): Set<number> {
  const numbers = new Set<number>();
  const pattern = new RegExp(`\\b${kind === "Figure" ? "Fig(?:ure|s|ures)?\\.?" : "Tables?"}\\s+(\\d+)(?:\\s*[-–]\\s*(\\d+))?`, "gi");
  for (const match of text.matchAll(pattern)) {
    if (/\bexcept (?:for|in)\s+$/i.test(text.slice(0, match.index))) continue;
    const from = Number(match[1]);
    const to = Math.min(Number(match[2] ?? from), from + 20);
    for (let n = from; n <= to; n++) numbers.add(n);
  }
  return numbers;
}

function labelNumber(label: string | null): number | null {
  const match = label?.match(/(\d+)$/);
  return match ? Number(match[1]) : null;
}

/** Joins whole pieces up to the passage limit; only the first piece may be cut. */
function pack(pieces: string[]): { text: string; used: number; truncated: boolean } {
  let text = pieces[0] ?? "";
  const truncated = text.length > PASSAGE_CHARS;
  text = text.slice(0, PASSAGE_CHARS);
  let used = 1;
  for (const piece of pieces.slice(1)) {
    if (text.length + piece.length + 2 > PASSAGE_CHARS) break;
    text += `\n\n${piece}`;
    used += 1;
  }
  return { text, used, truncated };
}

function neighbours(all: Scored[], anchor: Scored, taken: Set<string>): Scored[] {
  const same = (item: Scored) =>
    item.block.kind === "paragraph" &&
    !item.block.verbatim &&
    !taken.has(item.id) &&
    item.sectionPath === anchor.sectionPath &&
    item.block.subheading === anchor.block.subheading;
  const after: Scored[] = [];
  for (let i = anchor.index + 1; i < all.length && all[i].sectionPath === anchor.sectionPath; i++) {
    if (all[i].block.kind !== "paragraph") continue;
    if (!same(all[i])) break;
    after.push(all[i]);
  }
  return after;
}

/** A finding can lean on an earlier one under the same heading, so the passage starts there when both fit. */
function leadUp(all: Scored[], anchor: Scored, taken: Set<string>): Scored[] {
  const before = all.filter(
    (item) =>
      item.index < anchor.index && item.kind === "paragraph" && !item.block.verbatim &&
      item.sectionPath === anchor.sectionPath && item.block.subheading === anchor.block.subheading,
  );
  const first = before.findIndex((item) => isFinding(item.phenomenonFit));
  if (first < 0) return [];
  const lead = before.slice(first);
  const size = [...lead, anchor].reduce((sum, item) => sum + item.block.text.length + 2, 0);
  return size <= PASSAGE_CHARS && !lead.some((item) => taken.has(item.id)) ? lead : [];
}

/** A paragraph, the captions of the figures it cites, and the paragraphs around it. */
function paragraphPassage(all: Scored[], anchor: Scored, role: PassageRole, taken: Set<string>): Passage {
  const core = [...(role === "finding" ? leadUp(all, anchor, taken) : []), anchor];
  const cited = referenced(core.map((item) => item.block.text).join(" "), "Figure");
  const captions = all.filter((item) => item.kind === "figure" && cited.has(labelNumber(item.label) ?? -1));
  const pieces = [...core, ...captions, ...neighbours(all, anchor, taken)];
  const packed = pack(pieces.map((item) => item.block.text));
  for (const item of pieces.slice(0, packed.used)) {
    if (item.kind === "figure") {
      item.selectedAs ??= role;
      continue;
    }
    taken.add(item.id);
    item.selectedAs = role;
  }
  const { assessment } = anchor;
  const describes = role === "setup" || role === "limitation";
  return {
    role,
    sectionPath: anchor.sectionPath,
    text: packed.text,
    truncated: packed.truncated,
    assessment:
      describes && assessment
        ? { fit: "adjacent", reason: `Describes the study's ${role === "setup" ? "setup" : "limits"}.` }
        : assessment,
  };
}

/** Sibling tables with the same columns, with the sentences that explain them. */
function tablePassage(all: Scored[], group: Scored[]): Passage {
  const tables: Scored[] = [];
  let size = 0;
  for (const table of group) {
    if (tables.length && size + table.block.text.length + 2 > PASSAGE_CHARS) break;
    tables.push(table);
    size += table.block.text.length + 2;
  }
  const numbers = tables.map((table) => labelNumber(table.label));
  const explaining: string[] = [];
  for (const item of all) {
    if (item.kind !== "paragraph" || item.block.verbatim) continue;
    const sentences = splitSentences(item.block.text);
    for (const [index, sentence] of sentences.entries()) {
      const cited = referenced(sentence, "Table");
      if (!numbers.some((number) => number !== null && cited.has(number))) continue;
      for (const kept of [sentence, sentences[index + 1]]) {
        if (!kept || size + kept.length + 2 > PASSAGE_CHARS) break;
        if (explaining.includes(kept)) continue;
        explaining.push(kept);
        size += kept.length + 2;
      }
    }
  }
  for (const table of tables) table.selectedAs = "table";
  const text = [explaining.join(" "), ...tables.map((table) => table.block.text)].filter(Boolean).join("\n\n");
  const labels = tables.map((table) => table.label).filter(Boolean).join(", ");
  return {
    role: "table",
    sectionPath: labels ? `${tables[0].sectionPath}, ${labels}` : tables[0].sectionPath,
    text: text.slice(0, PASSAGE_CHARS),
    truncated: text.length > PASSAGE_CHARS,
    assessment: tables[0].assessment,
  };
}

function groupTables(tables: Scored[]): Scored[][] {
  const groups: Scored[][] = [];
  for (const table of [...tables].sort((a, b) => a.index - b.index)) {
    const key = table.block.columns.join("|");
    const last = groups.at(-1);
    if (last && last[0].block.columns.join("|") === key && table.index - last.at(-1)!.index === 1) {
      const size = last.reduce((sum, item) => sum + item.block.text.length + 2, 0);
      if (size + table.block.text.length <= PASSAGE_CHARS) {
        last.push(table);
        continue;
      }
    }
    groups.push([table]);
  }
  const best = (group: Scored[]) => Math.max(...group.map((item) => item.score));
  return groups.sort(
    (a, b) => fitRank(a[0].phenomenonFit) - fitRank(b[0].phenomenonFit) || best(b) - best(a) || b.length - a.length,
  );
}

/** Takes the best block under each subheading before a second one from the same place. */
function spread(items: Scored[], limit: number): Scored[] {
  const place = (item: Scored) => `${item.sectionPath}|${item.block.subheading ?? ""}`;
  const seen = new Set<string>();
  const first = items.filter((item) => !seen.has(place(item)) && seen.add(place(item)));
  return [...first, ...items.filter((item) => !first.includes(item))].slice(0, limit);
}

function choosePassages(all: Scored[], focus: PhenomenonFocus | null): Passage[] {
  const byScore = [...all].sort((a, b) => b.score - a.score || a.index - b.index);
  const taken = new Set<string>();
  const prose = byScore.filter((item) => item.kind === "paragraph" && !item.block.verbatim && item.block.text.length > 60);
  const reported = prose.filter((item) => isResultSection(item.sectionPath));
  const findings = reported.filter((item) => isFinding(item.phenomenonFit));

  const passages: Passage[] = [];
  const addParagraphs = (items: Scored[], role: PassageRole, limit: number) => {
    let added = 0;
    for (const item of items) {
      if (added >= limit) break;
      if (taken.has(item.id)) continue;
      passages.push(paragraphPassage(all, item, role, taken));
      added += 1;
    }
  };

  if (findings.length) {
    addParagraphs(spread(findings, findings.length), "finding", MAX_FINDINGS);
  } else {
    const usual = reported.filter((item) => PREFERRED_SECTION.test(item.sectionPath));
    addParagraphs(spread(usual.length ? usual : reported.length ? reported : prose, 12), "context", 4);
  }

  const tables = all.filter((item) => item.kind === "table");
  const relevant = focus ? tables.filter((item) => isFinding(item.phenomenonFit)) : byScore.filter((item) => item.kind === "table").slice(0, 1);
  for (const group of groupTables(relevant).slice(0, MAX_TABLES)) passages.push(tablePassage(all, group));

  const names = (item: Scored) => Boolean(focus?.exact.test(item.block.text) || focus?.broader?.test(item.block.text));
  const setup = prose
    .filter((item) => SETUP_SECTION.test(item.sectionPath) && isResultSection(item.sectionPath) && SETUP_TEXT.test(item.block.text))
    .sort((a, b) => Number(names(b)) - Number(names(a)) || a.index - b.index);
  addParagraphs(setup, "setup", 1);

  const limits = prose
    .filter((item) => LIMITATION_SECTION.test(item.sectionPath))
    .sort((a, b) => Number(names(b)) - Number(names(a)) || Number(LIMITATION_TEXT.test(b.block.text)) - Number(LIMITATION_TEXT.test(a.block.text)) || a.index - b.index);
  const whole = limits.filter((item) => item.sectionPath === limits[0].sectionPath).sort((a, b) => a.index - b.index);
  const fits = whole.reduce((sum, item) => sum + item.block.text.length + 2, 0) <= PASSAGE_CHARS;
  addParagraphs(fits ? whole : limits, "limitation", 1);
  return passages;
}

/** Picks the passages of one paper that answer the question, in the order they should be read. */
export function selectCandidatePassages(
  candidate: ArxivCandidate,
  payload?: ArxivPaperPayload,
  options: { query?: string; profile?: QueryProfile } = {},
): PassageSelection {
  const gatedSections = payload?.sections?.length
    ? gateScientificSections([...payload.sections]).filter((section) => !textContainsCatalogueMarkers(section.text))
    : [];
  const query = options.query ?? "";
  const focus = options.profile ? phenomenonFocus(query, options.profile) : null;
  const usable = gatedSections.length > 0;
  const blocks = usable
    ? payload?.blocks?.length
      ? payload.blocks
      : blocksFromSections(gatedSections)
    : payload?.fullText && payload.fetchResult !== "abstract"
      ? blocksFromSections([{ sectionPath: "full_text", text: payload.fullText }])
      : [];

  const scored = scoreBlocks(blocks, candidate.title, query || candidate.title, focus);
  const chosen = blocks.length ? choosePassages(scored, focus) : [];
  const abstract: Passage[] = candidate.abstract
    ? [{
        role: "abstract",
        sectionPath: "abstract",
        text: candidate.abstract,
        truncated: false,
        assessment: focus ? classifyText({ title: candidate.title, sectionPath: "abstract", text: candidate.abstract }, focus) : null,
      }]
    : [];
  const hasFindings = chosen.some((passage) => isFinding(passage.assessment?.fit));
  const passages = (hasFindings ? [...chosen, ...abstract] : [...abstract, ...chosen]).slice(0, MAX_PASSAGES);

  const hits = passages.map((passage, index): EvidenceHit => ({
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
    contentLevel: usable ? payload?.contentLevel : "abstract_only",
    passageRole: passage.role,
    ...(focus && passage.assessment
      ? {
          phenomenonFit: passage.assessment.fit,
          phenomenonReason: passage.assessment.reason,
          phenomenonCriteria: focus.criterionIds,
        }
      : {}),
  }));

  return {
    hits,
    availableSections: gatedSections.map((section) => section.sectionPath),
    extractedSections: [...new Set(scored.filter((item) => item.selectedAs).map((item) => item.sectionPath))],
    selectedSections: passages.map((passage) => passage.sectionPath),
    truncated: passages.some((passage) => passage.truncated),
    fetchResult: payload?.fetchResult ?? (usable ? "html" : candidate.abstract ? "abstract" : "unavailable"),
    blocks,
    ranking: [...scored]
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ block: _block, index: _index, assessment: _assessment, ...row }) => row),
  };
}
