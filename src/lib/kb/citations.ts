export type ChatCitation = {
  key: string;
  title: string;
  arxivId: string | null;
  url: string;
  sectionPath: string | null;
  chunkIndex: number;
  score: number;
  excerpt: string;
};

export type ChatClaim = {
  index: number;
  citationKeys: string[];
};

export function extractClaims(answer: string, citations: ChatCitation[]): ChatClaim[] {
  const found = new Map<number, Set<string>>();
  for (const match of answer.matchAll(/\[(\d+)\]/g)) {
    const index = Number(match[1]);
    const cite = citations[index - 1];
    if (!cite) continue;
    const set = found.get(index) ?? new Set<string>();
    set.add(cite.key);
    found.set(index, set);
  }
  return [...found.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, keys]) => ({ index, citationKeys: [...keys] }));
}

export function citationCheck(answer: string, citations: ChatCitation[]) {
  const used = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const missing = used.filter((n) => n < 1 || n > citations.length);
  const unused = citations
    .map((_, i) => i + 1)
    .filter((n) => !used.includes(n));
  return {
    ok: missing.length === 0,
    used,
    missing,
    unused,
  };
}
