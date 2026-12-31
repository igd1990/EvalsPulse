import {
  elementChildren,
  findOutermost,
  hasClass,
  parseHtml,
  type HtmlNode,
} from "@/lib/kb/html-tree";

export type PaperBlock = {
  id: string;
  kind: "paragraph" | "table" | "figure";
  sectionPath: string;
  subheading: string | null;
  label: string | null;
  text: string;
  caption: string | null;
  columns: string[];
  rows: string[][];
  /** Prompt listings and code: the paper quotes this text, it does not claim it. */
  verbatim: boolean;
};

/** `path` includes the parent heading, because "5.2 Prompt choice" only reads as a result under "5 Results". */
export type BlockSection = { heading: string; path: string; blocks: PaperBlock[] };

const HIDDEN_TAGS = new Set([
  "annotation", "annotation-xml", "script", "style", "nav", "header", "footer", "button", "svg", "head", "noscript",
]);
const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "body", "dd", "div", "dl", "dt", "figcaption", "figure", "h1", "h2",
  "h3", "h4", "h5", "h6", "html", "li", "main", "ol", "p", "pre", "section", "table", "tbody", "td", "th", "thead",
  "tr", "ul",
]);
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060-\u2064\ufeff]/g;

function clean(text: string): string {
  return text
    .replace(INVISIBLE, "")
    .replace(/\u2212/g, "-")
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:)\]])/g, "$1")
    .trim();
}

function rawText(node: HtmlNode | string): string {
  if (typeof node === "string") return node;
  if (HIDDEN_TAGS.has(node.tag)) return "";
  if (node.tag === "br") return " ";
  if (node.tag === "msub" || node.tag === "msup") {
    const [base = "", script = ""] = elementChildren(node).map(rawText);
    return `${base.trim()}${node.tag === "msub" ? "_" : "^"}${script.trim()}`;
  }
  if (node.tag === "msubsup") {
    const [base = "", sub = "", sup = ""] = elementChildren(node).map(rawText);
    return `${base.trim()}_${sub.trim()}^${sup.trim()}`;
  }
  if (node.tag === "mfrac") return elementChildren(node).map(rawText).join("/");
  if (hasClass(node, "ltx_note")) {
    const note = findOutermost(node, (child) => hasClass(child, "ltx_note_content"))[0];
    if (!note) return "";
    const body = note.children
      .filter((child) => typeof child === "string" || !(hasClass(child, "ltx_note_mark") || hasClass(child, "ltx_tag_note")))
      .map(rawText)
      .join("");
    return body.trim() ? ` (${body.trim()})` : "";
  }
  const inner = node.children.map(rawText).join("");
  return BLOCK_TAGS.has(node.tag) || isCell(node) || isRow(node) ? ` ${inner} ` : inner;
}

export function nodeText(node: HtmlNode | string): string {
  return clean(rawText(node));
}

function isTabular(node: HtmlNode): boolean {
  return node.tag === "table" || hasClass(node, "ltx_tabular");
}

function isEquation(node: HtmlNode): boolean {
  return isTabular(node) && node.classes.some((name) => /^ltx_(equation|eqn)/.test(name));
}

function isRow(node: HtmlNode): boolean {
  return node.tag === "tr" || hasClass(node, "ltx_tr");
}

function isCell(node: HtmlNode): boolean {
  return node.tag === "td" || node.tag === "th" || hasClass(node, "ltx_td") || hasClass(node, "ltx_th");
}

function span(node: HtmlNode, name: "colspan" | "rowspan"): number {
  return Math.min(50, Math.max(1, Number(node.attrs.match(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, "i"))?.[1] ?? 1)));
}

function tableRows(table: HtmlNode): string[][] {
  const carried: Array<{ text: string; left: number } | undefined> = [];
  const rows: string[][] = [];
  for (const row of findOutermost(table, isRow, isTabular)) {
    const cells: string[] = [];
    const fillCarried = () => {
      while (carried[cells.length]?.left) {
        const held = carried[cells.length]!;
        held.left -= 1;
        cells.push(held.text);
      }
    };
    for (const cell of findOutermost(row, isCell)) {
      fillCarried();
      const text = nodeText(cell);
      const down = span(cell, "rowspan") - 1;
      for (let column = 0; column < span(cell, "colspan"); column++) {
        if (down > 0) carried[cells.length] = { text: column === 0 ? text : "", left: down };
        cells.push(column === 0 ? text : "");
      }
    }
    fillCarried();
    if (cells.some(Boolean)) rows.push(cells);
  }
  return rows;
}

function isDataTable(rows: string[][]): boolean {
  return rows.length >= 2 && rows.filter((row) => row.filter(Boolean).length >= 2).length >= 2;
}

function rowText(row: string[]): string {
  return row.join(" | ").replace(/(?:\s*\|\s*)+$/, "").trim();
}

/** The caption that belongs to this figure rather than to a panel inside it. */
function ownCaption(figure: HtmlNode): HtmlNode | undefined {
  return findOutermost(figure, (node) => node.tag === "figcaption" || node.tag === "caption", (node) => node.tag === "figure")[0];
}

function labelOf(caption: string): string | null {
  const match = caption.match(/^(Table|Figure|Fig\.|Algorithm|Listing)\s+([A-Z]?\.?\d+(?:\.\d+)*)/i);
  if (!match) return null;
  const name = /^fig/i.test(match[1]) ? "Figure" : match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
  return `${name} ${match[2]}`;
}

function typewriterShare(nodes: Array<HtmlNode | string>): number {
  let total = 0;
  let mono = 0;
  const walk = (node: HtmlNode | string, inside: boolean) => {
    if (typeof node === "string") {
      const length = node.trim().length;
      total += length;
      if (inside) mono += length;
      return;
    }
    if (HIDDEN_TAGS.has(node.tag)) return;
    const typed =
      inside || node.tag === "pre" || node.tag === "code" ||
      hasClass(node, "ltx_font_typewriter") || hasClass(node, "ltx_verbatim") || hasClass(node, "ltx_listing");
    for (const child of node.children) walk(child, typed);
  };
  for (const node of nodes) walk(node, false);
  return total ? mono / total : 0;
}

/** A bold phrase that opens a paragraph and acts as its heading. */
function runInHeading(nodes: Array<HtmlNode | string>): string | null {
  const first = nodes.find((node) => typeof node !== "string" || node.trim());
  if (!first || typeof first === "string") return null;
  const bold = first.tag === "b" || first.tag === "strong" || hasClass(first, "ltx_font_bold");
  const text = nodeText(first);
  return bold && text.length >= 3 && text.length <= 80 && /[a-z]/i.test(text) ? text.replace(/[.:]$/, "") : null;
}

/** Splits a paper page into headed sections of paragraphs, whole tables and figure captions. */
export function parsePaperBlocks(html: string): { sections: BlockSection[]; tableCount: number } {
  const root = parseHtml(html);
  const page = findOutermost(root, (node) => hasClass(node, "ltx_page_content"))[0] ?? root;
  const scope = findOutermost(page, (node) => node.tag === "article")[0] ?? page;

  const sections: BlockSection[] = [{ heading: "", path: "", blocks: [] }];
  let parent = "";
  let subheading: string | null = null;
  let count = 0;
  let tableCount = 0;

  const push = (block: Partial<PaperBlock> & Pick<PaperBlock, "kind" | "text">) => {
    const section = sections[sections.length - 1];
    section.blocks.push({
      id: `b${count++}`,
      sectionPath: section.path,
      subheading,
      label: null,
      caption: null,
      columns: [],
      rows: [],
      verbatim: false,
      ...block,
    });
  };

  const pushTable = (tables: HtmlNode[], caption: string, notes: string[]) => {
    const panels = tables.map(tableRows).filter(isDataTable);
    const rows = panels.flat();
    const label = labelOf(caption);
    tableCount += 1;
    push({
      kind: "table",
      label,
      caption: caption || null,
      columns: panels[0].find((row) => row[0] && row.filter(Boolean).length >= 2) ?? [],
      rows,
      text: [caption, ...rows.map(rowText), ...notes].filter(Boolean).join("\n"),
    });
  };

  const pushFigure = (figure: HtmlNode) => {
    const caption = ownCaption(figure);
    const panels = findOutermost(figure, (node) => node.tag === "figure");
    if (!caption && panels.length) {
      for (const child of figure.children) walk([child]);
      return;
    }
    const captionText = caption ? nodeText(caption) : "";
    const tables = findOutermost(figure, (node) => isTabular(node) && !isEquation(node));
    const panelCaptions = panels.map(ownCaption).flatMap((node) => (node ? [nodeText(node)] : []));
    if (tables.some((table) => isDataTable(tableRows(table)))) {
      const notes = findOutermost(figure, (node) => node.tag === "p", (node) => isTabular(node) || node.tag === "figcaption").map(nodeText);
      pushTable(tables, captionText, [...panelCaptions, ...notes.filter((note) => note.length > 20)]);
      return;
    }
    const text = [captionText, ...panelCaptions].filter(Boolean).join("\n");
    if (text) push({ kind: "figure", label: labelOf(captionText), caption: captionText || null, text });
  };

  const pushRun = (nodes: Array<HtmlNode | string>) => {
    const text = clean(nodes.map(rawText).join(""));
    if (!/[a-z]{2}/i.test(text)) return;
    subheading = runInHeading(nodes) ?? subheading;
    push({ kind: "paragraph", text, verbatim: typewriterShare(nodes) > 0.5 });
  };

  const pushEquation = (node: HtmlNode) => {
    const text = nodeText(node);
    if (!text) return;
    const last = sections[sections.length - 1].blocks.at(-1);
    if (last?.kind === "paragraph" && !last.verbatim) last.text = `${last.text} ${text}`;
    else push({ kind: "paragraph", text });
  };

  const isBlock = (node: HtmlNode): boolean =>
    BLOCK_TAGS.has(node.tag) || isTabular(node) || elementChildren(node).some((child) => !HIDDEN_TAGS.has(child.tag) && isBlock(child));

  const walk = (nodes: Array<HtmlNode | string>) => {
    let run: Array<HtmlNode | string> = [];
    const flush = () => {
      if (run.length) pushRun(run);
      run = [];
    };
    for (const node of nodes) {
      if (typeof node === "string") {
        run.push(node);
        continue;
      }
      if (HIDDEN_TAGS.has(node.tag)) continue;
      if (!isBlock(node)) {
        run.push(node);
        continue;
      }
      if (hasClass(node, "ltx_note")) {
        run.push(node);
        continue;
      }
      flush();
      if (/^h[1-6]$/.test(node.tag)) {
        const heading = nodeText(node);
        if (node.tag === "h2" || node.tag === "h3") {
          if (node.tag === "h2") parent = heading;
          const path = node.tag === "h3" && parent ? `${parent} > ${heading}` : heading;
          sections.push({ heading, path, blocks: [] });
          subheading = null;
        } else if (node.tag !== "h1") {
          subheading = heading || null;
        }
      } else if (isEquation(node)) pushEquation(node);
      else if (node.tag === "figure") pushFigure(node);
      else if (isTabular(node)) {
        if (isDataTable(tableRows(node))) pushTable([node], "", []);
        else walk(findOutermost(node, isCell).flatMap((cell) => cell.children));
      } else if (node.tag === "pre") {
        const text = nodeText(node);
        if (text) push({ kind: "paragraph", text, verbatim: true });
      } else walk(node.children);
    }
    flush();
  };

  walk(scope.children);
  return { sections, tableCount };
}

/** Paragraph blocks for text that has no markup, such as a PDF or an older payload. */
export function blocksFromSections(sections: Array<{ sectionPath: string; text: string }>): PaperBlock[] {
  let count = 0;
  return sections.flatMap((section) =>
    section.text
      .split(/\n{2,}/)
      .flatMap(splitLongParagraph)
      .map(clean)
      .filter((text) => /[a-z]{2}/i.test(text))
      .map((text) => ({
        id: `b${count++}`,
        kind: "paragraph" as const,
        sectionPath: section.sectionPath,
        subheading: null,
        label: null,
        text,
        caption: null,
        columns: [],
        rows: [],
        verbatim: false,
      })),
  );
}

function splitLongParagraph(text: string): string[] {
  if (text.length <= 1200) return [text];
  const parts: string[] = [];
  let buffer = "";
  for (const sentence of text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/)) {
    if (buffer && buffer.length + sentence.length > 900) {
      parts.push(buffer);
      buffer = "";
    }
    buffer = buffer ? `${buffer} ${sentence}` : sentence;
  }
  if (buffer) parts.push(buffer);
  return parts;
}
