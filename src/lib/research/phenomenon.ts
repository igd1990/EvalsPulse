import type { QueryProfile } from "@/lib/research/types";

/**
 * How closely a passage tests what the question asks about.
 * direct: varies exactly that thing and reports a result.
 * broader: varies something that includes it, so the effect cannot be pinned on it alone.
 * adjacent: mentions it, or reports a related result. unrelated: neither.
 */
export type PhenomenonFit = "direct" | "broader" | "adjacent" | "unrelated";

export type PhenomenonAssessment = { fit: PhenomenonFit; reason: string };

export type PhenomenonFocus = {
  id: string;
  label: string;
  exact: RegExp;
  broader: RegExp | null;
  /** The factor is itself a measured bias, so a passage need not vary it. */
  measured: boolean;
  target: RegExp | null;
  criterionIds: string[];
  searchTerms: string[];
  /** What broader evidence cannot show. */
  limit: string | null;
  limitStated: RegExp | null;
};

type Factor = Omit<PhenomenonFocus, "target"> & { asks: RegExp };

const TEMPLATE = String.raw`templates?|prompt (?:variants?|variations?|designs?|versions?)`;

const re = (source: string) => new RegExp(`\\b(?:${source})\\b`, "i");

/** Order matters: the first factor the question asks about wins. */
const FACTORS: Factor[] = [
  {
    id: "context_position",
    label: "position of evidence in a long context",
    asks: /\blong[- ]context\b(?=[\s\S]*\bposition)|\bposition of (?:the )?relevant\b|\blost in the middle\b/i,
    exact: re(String.raw`(?:context|document|evidence|passage) position|position of (?:the )?(?:relevant|gold)|lost in the middle|middle of the (?:context|input)`),
    broader: null,
    measured: true,
    criterionIds: [],
    searchTerms: ["context position", "lost in the middle", "relevant document"],
    limit: null,
    limitStated: null,
  },
  {
    id: "answer_order",
    label: "order of the compared answers",
    asks: re(String.raw`position(?:al)? bias|swap(?:s|ped|ping)?|(?:answer|response|reply|candidate|presentation) (?:order|position)s?|order of (?:the |two |both )*(?:answers|responses|replies|candidates)`),
    exact: re(String.raw`position(?:al)? (?:bias(?:es)?|preference)|swap(?:s|ped|ping)?|(?:answer|response|reply|candidate|presentation) (?:order|position)s?|order of (?:the |two |both )*(?:answers|responses|replies|candidates)|(?:opposite|different|first|second) positions?`),
    broader: null,
    measured: true,
    criterionIds: ["EQ05"],
    searchTerms: ["position bias", "answer order", "swapped order", "first position"],
    limit: null,
    limitStated: null,
  },
  {
    id: "response_length",
    label: "length of the judged answers",
    asks: re(String.raw`length bias|verbos\w*|(?:longer|shorter|long|short) (?:answers?|responses?|replies|outputs?|summaries)|(?:answer|response|reply|output)s? length|length of (?:the )?(?:answers?|responses?|replies)`),
    exact: re(String.raw`length bias(?:es)?|verbos\w*|(?:longer|shorter) (?:answers?|responses?|replies|outputs?|summaries|ones?)|(?:answer|response|reply|output) length|length of (?:the )?(?:answers?|responses?|replies)`),
    broader: null,
    measured: true,
    criterionIds: ["EQ06"],
    searchTerms: ["length bias", "longer responses", "verbosity"],
    limit: null,
    limitStated: null,
  },
  {
    id: "self_preference",
    label: "preference for the judge's own outputs",
    asks: re(String.raw`self[- ](?:preference|enhancement|bias)|(?:its|their) own (?:outputs?|answers?|responses?|generations?)`),
    exact: re(String.raw`self[- ](?:preference|enhancement|bias)|(?:its|their) own (?:outputs?|answers?|responses?|generations?)`),
    broader: null,
    measured: true,
    criterionIds: ["EQ07"],
    searchTerms: ["self-preference", "self-enhancement bias", "own outputs"],
    limit: null,
    limitStated: null,
  },
  {
    id: "answer_style",
    label: "tone and style of the judged answers",
    asks: re(String.raw`tone|superficial|engaging|(?:answer|response|reply|writing) style|style of (?:the )?(?:answers?|responses?)`),
    exact: re(String.raw`tone|superficial\w*|engaging|stylistic|(?:answer|response|reply|writing) style`),
    broader: null,
    measured: true,
    criterionIds: ["EQ06"],
    searchTerms: ["superficial qualities", "engaging tone", "style bias"],
    limit: null,
    limitStated: null,
  },
  {
    id: "temperature",
    label: "sampling temperature",
    asks: re(String.raw`temperatures?`),
    exact: re(String.raw`temperatures?`),
    broader: null,
    measured: false,
    criterionIds: ["EQ08"],
    searchTerms: ["temperature", "self-consistency", "sampling"],
    limit: null,
    limitStated: null,
  },
  {
    id: "prompt_format",
    label: "prompt formatting",
    asks: re(String.raw`(?:prompt|instruction|input|judge)s?(?: \w+){0,2} (?:format(?:s|ting)?|layouts?|structure)|format(?:s|ting)? of (?:the )?(?:\w+ )?(?:prompt|instruction|input)s?|json|markdown|formatting`),
    exact: re(String.raw`(?:prompt|instruction|input) (?:formats?|layouts?|structures?)|formatting|layouts?|markdown|json|xml|yaml|delimiters?|white ?space|indentation|bullet(?:ed)? (?:points?|lists?)|capitali[sz]ation`),
    broader: re(TEMPLATE),
    measured: false,
    criterionIds: ["EQ06"],
    searchTerms: ["prompt template", "template", "layout", "prompt format", "prompt structure"],
    limit:
      "Study limit: the prompt templates compared in this evidence also differ in wording, so it does not show that formatting alone caused the differences.",
    limitStated: /\bword(?:ing|ed|s)\b/i,
  },
  {
    id: "prompt_template",
    label: "prompt templates",
    asks: re(TEMPLATE),
    exact: re(TEMPLATE),
    broader: null,
    measured: false,
    criterionIds: ["EQ06"],
    searchTerms: ["prompt template", "template", "prompt variant"],
    limit: null,
    limitStated: null,
  },
  {
    id: "prompt_wording",
    label: "prompt wording",
    asks: re(String.raw`(?:prompt|instruction|question|judge)s?(?: \w+){0,2} (?:wordings?|phrasings?)|word(?:ing|ed)|(?:re|para)?phras\w+`),
    exact: re(String.raw`word(?:ing|ed)s?|reword\w*|(?:re|para)?phras(?:e|ed|es|ing|ings)`),
    broader: re(TEMPLATE),
    measured: false,
    criterionIds: ["EQ06"],
    searchTerms: ["prompt wording", "paraphrase", "rephrasing", "prompt template"],
    limit:
      "Study limit: the prompt templates compared in this evidence also differ in layout and structure, so it does not show that wording alone caused the differences.",
    limitStated: /\b(?:layout|format(?:ting)?|structure)\b/i,
  },
  {
    id: "repeat_runs",
    label: "repeated judgments",
    asks: re(String.raw`repeat(?:ed|ability)|(?:self[- ])?consisten(?:t|cy)|self-agreement|test-retest`),
    exact: re(String.raw`repeat(?:ed|ability|ing)|consistency|(?:in|self[- ])consisten(?:t|cy|cies)|self-agreement|flip(?:ped|ping|s)|test-retest`),
    broader: null,
    measured: true,
    criterionIds: ["EQ08"],
    searchTerms: ["repeated judgments", "self-consistency", "flipped judgments"],
    limit: null,
    limitStated: null,
  },
  {
    id: "transfer",
    label: "transfer to other settings",
    asks: re(String.raw`transfer\w*|out[- ]of[- ]domain|across (?:domains|tasks|languages)`),
    exact: re(String.raw`transfer\w*|out[- ]of[- ]domain|(?:across|different|other|unseen) (?:domains|tasks|languages)|generali[sz]\w+`),
    broader: null,
    measured: false,
    criterionIds: ["EQ12"],
    searchTerms: ["cross-domain", "transfer", "generalization across tasks"],
    limit: null,
    limitStated: null,
  },
];

const JUDGE = /\b(?:judg\w*|evaluators?|raters?|llm-as-a-judge|llm-based evaluation)\b/i;

const VARIED_BEFORE = String.raw`(?:var(?:y|ying|ied|ies|iations? (?:in|of))|chang(?:e|es|ed|ing)|alter(?:ed|ing)?|switch(?:ed|ing)?|different|various|diverse|each|across|between|per|by|with|which|higher|lower|sensitiv(?:e|ity) to|depend(?:s|ed|ent|ing)? (?:up)?on|(?:impact|effect|influence|role|choice) of|due to|because of|attribut\w+ to|driven by|the)`;
const VARIED_AFTER = String.raw`(?:affect\w*|influenc\w*|chang\w*|matter\w*|caus\w*|lead\w*|led|impact\w*|result\w* in|shift\w*|sensitivity|alter\w*|rank\w*|differ\w*)`;
const EFFECT =
  /\b(?:sensitiv\w*|insensitive|robust|significant\w*|differ(?:s|ed|ences?)?|var(?:y|ies|ied|ying|iance|iability)|chang\w+|caus\w+|lead(?:s|ing)? to|led to|drop\w*|decreas\w+|increas\w+|improv\w+|higher|lower|larger|smaller|greater|stronger|weaker|better|worse|outperform\w*|affect\w*|influenc\w+|impact\w*|prefer\w*|favou?r\w*|biased|preferential|exhibit\w*|shift\w*|flip\w*|inconsisten\w*|degrad\w+|result(?:s|ed)? in|far apart|unaffected|no effect)\b/i;
const REPORTED =
  /\b(?:we (?:also )?(?:find|found|observe|observed|see|saw|show|report|note)|results? (?:show|indicate|suggest|reveal)s?|findings? (?:show|indicate|suggest)s?|as shown|shown? in|(?:table|figure|fig\.) ?\d|notably|demonstrates? that|can (?:cause|lead|change)|is (?:highly|more|less|very) )\b/i;
const AIM =
  /\b(?:we (?:aim|examine|investigate|study|explore|propose|introduce|present|develop|plan|hope|demonstrated? (?:our|an|the))|in this (?:paper|work|study|section)|our (?:goal|aim|contributions?)|insufficiently|inadequately|under-?explored|remains? unclear|should be|future (?:work|research))\b/i;
const CITED_WORK = /\(\s*(?:e\.g\.,?\s*)?[A-Z][\w'’-]+(?: et al\.| and [A-Z]\w+| & [A-Z]\w+)?,? (?:19|20)\d{2}/;
const ISOLATED =
  /\b(?:(?:same|identical|fixed|constant|unchanged) (?:wording|content|instructions?|semantics|meaning)|only the (?:format(?:ting)?|layout|wording|structure)|semantic(?:ally)?[- ](?:equivalent|preserving)|without changing the (?:wording|content|meaning))\b/i;
const OUTCOME_COLUMN =
  /\b(?:acc\w*|accuracy|agreement|bias|consisten\w*|correlation|error|f1|kappa|precision|preference|rate|recall|scores?|verdicts?|win)\b|acc_/i;

const NOT_A_RESULT_SECTION =
  /\b(?:introduction|related work|background|conclusions?|preliminar\w+|notation|motivation|future work|limitations?|proofs?|derivations?|(?:worked|illustrative)[^,]* examples?)\b/i;
/** Elsewhere, a sentence has to say that it reports a result. */
const RESULT_SECTION = /\b(?:abstract|results?|findings?|analysis|ablations?|discussion)\b/i;

export function isResultSection(sectionPath: string | null | undefined): boolean {
  return !NOT_A_RESULT_SECTION.test(sectionPath ?? "");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A focus for a factor the list above does not cover, built from the analysed question. */
function genericFactor(profile: QueryProfile): Factor | null {
  const variable = profile.independentVariables?.find((item) => /[a-z]{4}/i.test(item));
  if (!variable) return null;
  const words = variable.toLowerCase().split(/[^a-z0-9-]+/).filter((word) => word.length > 3 && !JUDGE.test(word));
  if (!words.length) return null;
  return {
    id: "generic",
    label: variable,
    asks: /$^/,
    exact: re(words.length === 1 ? `${escapeRegExp(words[0])}\\w*` : words.map(escapeRegExp).join(String.raw`(?:\W+\w+){0,2}\W+`)),
    broader: null,
    measured: false,
    criterionIds: [],
    searchTerms: [variable, ...words],
    limit: null,
    limitStated: null,
  };
}

/** What the question says is changed, or the bias it asks about. Null for general questions. */
export function phenomenonFocus(query: string, profile: QueryProfile): PhenomenonFocus | null {
  const embedding = /\bembedding\b/i.test(`${query} ${(profile.researchTarget ?? []).join(" ")}`);
  const factor =
    FACTORS.find((item) => item.asks.test(query)) ??
    FACTORS.find((item) => (profile.independentVariables ?? []).some((variable) => item.asks.test(variable))) ??
    genericFactor(profile);
  if (!factor) return null;
  const { asks: _asks, ...focus } = factor;
  const judged = JUDGE.test(`${query} ${(profile.researchTarget ?? []).join(" ")}`);
  return {
    ...focus,
    target: embedding ? /\bembedding/i : judged ? JUDGE : null,
  };
}

export function isNamedPhenomenon(focus: PhenomenonFocus | null): focus is PhenomenonFocus {
  return focus !== null && focus.id !== "generic";
}

export function splitSentences(text: string): string[] {
  return text.split(/(?<=\D[.!?])\s+(?=[A-Z("“])|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
}

function varies(sentence: string, term: RegExp): boolean {
  const source = term.source;
  return (
    new RegExp(`\\b${VARIED_BEFORE}\\s+(?:[\\w-]+\\s+){0,3}?${source}`, "i").test(sentence) ||
    new RegExp(`${source}\\W+(?:[\\w-]+\\W+){0,6}?${VARIED_AFTER}\\b`, "i").test(sentence)
  );
}

/** The factor is named only to say the result holds whatever its value is. */
function heldConstant(sentence: string, term: RegExp): boolean {
  return new RegExp(
    `\\b(?:no matter (?:which|what)|regardless of|irrespective of|(?:the )?same\\b[^.;]{0,60}?\\b(?:with|for|across|for each of)|one of)\\s+(?:[\\w-]+\\s+){0,4}?${term.source}`,
    "i",
  ).test(sentence);
}

function sentenceFit(sentence: string, focus: PhenomenonFocus, sectionPath: string): PhenomenonFit {
  const exact = focus.exact.test(sentence);
  const broader = Boolean(focus.broader?.test(sentence));
  if (!exact && !broader) return "unrelated";
  const term = exact ? focus.exact : focus.broader!;
  if (!EFFECT.test(sentence.replace(new RegExp(term.source, "gi"), " ")) || heldConstant(sentence, term)) return "adjacent";
  if (!focus.measured && !varies(sentence, term)) return "adjacent";
  if (!REPORTED.test(sentence) && (AIM.test(sentence) || !RESULT_SECTION.test(sectionPath))) return "adjacent";
  if (!isResultSection(sectionPath) && CITED_WORK.test(sentence)) return "adjacent";
  if (exact && (!broader || ISOLATED.test(sentence))) return "direct";
  return "broader";
}

const ORDER: PhenomenonFit[] = ["direct", "broader", "adjacent", "unrelated"];

/** Lower is closer. Passages that were never classified sort with adjacent ones. */
export function fitRank(fit: PhenomenonFit | null | undefined): number {
  return fit ? ORDER.indexOf(fit) : ORDER.indexOf("adjacent");
}

export function isFinding(fit: PhenomenonFit | null | undefined): boolean {
  return fit === "direct" || fit === "broader";
}

export function classifyTable(
  table: { caption: string | null; columns: string[]; rows: string[][] },
  focus: PhenomenonFocus,
): PhenomenonAssessment {
  const [first = "", ...measures] = table.columns;
  const caption = table.caption ?? "";
  const numeric = table.rows.filter((row) => row.slice(1).some((cell) => /^[-+]?\d*\.?\d+/.test(cell))).length;
  const labels = table.rows.map((row) => row[0] ?? "");
  const outcome = measures.some((column) => OUTCOME_COLUMN.test(column));
  if (numeric < 2 || !outcome) {
    const named = focus.exact.test(`${caption} ${first}`) || focus.broader?.test(`${caption} ${first}`);
    return { fit: named ? "adjacent" : "unrelated", reason: "The table has no measured outcome with numbers." };
  }
  if (focus.exact.test(first)) return { fit: "direct", reason: `Its rows vary "${first}".` };
  if (labels.filter((label) => focus.exact.test(label)).length >= 2) {
    return { fit: "direct", reason: "Its rows name the settings that were varied." };
  }
  if (focus.broader?.test(first)) return { fit: "broader", reason: `Its rows vary "${first}".` };
  const measured = focus.measured ? measures.find((column) => focus.exact.test(column)) : undefined;
  if (measured) return { fit: "direct", reason: `It measures "${measured}".` };
  const other = FACTORS.find((factor) => factor.id !== focus.id && !factor.measured && factor.exact.test(first));
  if (other) return { fit: "adjacent", reason: `Its rows vary "${first}" instead.` };
  if (focus.exact.test(caption) && varies(caption, focus.exact)) return { fit: "direct", reason: "Its caption names what was varied." };
  if (focus.broader?.test(caption) && varies(caption, focus.broader)) {
    return { fit: "broader", reason: "Its caption names what was varied." };
  }
  return { fit: "unrelated", reason: "Neither its rows nor its caption vary this." };
}

export function classifyText(
  passage: { title?: string; sectionPath?: string | null; text: string },
  focus: PhenomenonFocus,
): PhenomenonAssessment {
  let best: PhenomenonAssessment = { fit: "unrelated", reason: `It does not mention ${focus.label}.` };
  for (const sentence of splitSentences(passage.text)) {
    const fit = sentenceFit(sentence, focus, passage.sectionPath ?? "");
    if (fitRank(fit) >= fitRank(best.fit)) continue;
    const quote = sentence.length > 160 ? `${sentence.slice(0, 160)}…` : sentence;
    best = { fit, reason: isFinding(fit) ? `Reports a result: "${quote}"` : `Mentions ${focus.label} without testing it.` };
    if (fit === "direct") break;
  }
  if (isFinding(best.fit) && focus.target && !focus.target.test(`${passage.title ?? ""} ${passage.text}`)) {
    return { fit: "adjacent", reason: "The result is about a different kind of system." };
  }
  return best;
}

/** Says what a paper will show or how it counted, so quoting it would report nothing. */
const NOT_THE_RESULT_ITSELF = /\b(?:we (?:(?:then|also|next|further) )?(?:study|examine|investigate|test whether)|we will|future work|setups:)/i;

/** The sentence in which a passage reports its closest result. */
export function reportedResult(
  passage: { sectionPath?: string | null; text: string },
  focus: PhenomenonFocus,
): string | null {
  const rated = splitSentences(passage.text)
    .map((sentence) => ({ sentence, fit: sentenceFit(sentence, focus, passage.sectionPath ?? "") }))
    .filter((row) => isFinding(row.fit) && !NOT_THE_RESULT_ITSELF.test(row.sentence))
    .sort((a, b) => fitRank(a.fit) - fitRank(b.fit));
  return rated[0]?.sentence ?? null;
}

/** The limit to state when an answer relies on broader evidence, unless it already does. */
export function missingStudyLimit(answer: string, focus: PhenomenonFocus | null, fits: Array<PhenomenonFit | undefined>): string | null {
  if (!focus?.limit || !fits.includes("broader")) return null;
  const stated = splitSentences(answer).some((sentence) => /\b(?:alone|isolat\w+|by itself|separate\w*)\b/i.test(sentence) && focus.limitStated?.test(sentence));
  return stated ? null : focus.limit;
}
