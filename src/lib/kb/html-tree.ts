export type HtmlNode = {
  tag: string;
  classes: string[];
  attrs: string;
  children: Array<HtmlNode | string>;
};

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);
const RAW_TAGS = new Set(["script", "style", "textarea"]);
const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", times: "×", plusmn: "±", minus: "-", middot: "·", bull: "•",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] !== "#") return ENTITIES[body.toLowerCase()] ?? match;
    const code = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/** Enough of an HTML parser for arXiv pages, which are generated and well nested. */
export function parseHtml(html: string): HtmlNode {
  const root: HtmlNode = { tag: "#root", classes: [], attrs: "", children: [] };
  const stack = [root];
  const addText = (text: string) => {
    if (text) stack[stack.length - 1].children.push(decodeEntities(text));
  };
  TOKEN.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(html))) {
    addText(html.slice(cursor, match.index));
    cursor = TOKEN.lastIndex;
    if (match[1]) {
      const name = match[1].toLowerCase();
      const depth = stack.map((node) => node.tag).lastIndexOf(name);
      if (depth > 0) stack.length = depth;
      continue;
    }
    if (!match[2]) continue;
    const tag = match[2].toLowerCase();
    const attrs = match[3] ?? "";
    const classValue = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const node: HtmlNode = {
      tag,
      classes: (classValue?.[1] ?? classValue?.[2] ?? "").split(/\s+/).filter(Boolean),
      attrs,
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    if (VOID_TAGS.has(tag) || attrs.trimEnd().endsWith("/")) continue;
    if (RAW_TAGS.has(tag)) {
      const end = html.toLowerCase().indexOf(`</${tag}`, cursor);
      cursor = end < 0 ? html.length : end;
      TOKEN.lastIndex = cursor;
    }
    stack.push(node);
  }
  addText(html.slice(cursor));
  return root;
}

export function hasClass(node: HtmlNode, name: string): boolean {
  return node.classes.includes(name);
}

export function elementChildren(node: HtmlNode): HtmlNode[] {
  return node.children.filter((child): child is HtmlNode => typeof child !== "string");
}

/** Outermost descendants that match, without searching inside a match or a skipped subtree. */
export function findOutermost(
  node: HtmlNode,
  matches: (candidate: HtmlNode) => boolean,
  skip: (candidate: HtmlNode) => boolean = () => false,
): HtmlNode[] {
  return elementChildren(node).flatMap((child) => {
    if (matches(child)) return [child];
    if (skip(child)) return [];
    return findOutermost(child, matches, skip);
  });
}
