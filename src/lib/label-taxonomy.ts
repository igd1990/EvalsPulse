/**
 * Label taxonomy for EvalsPulse.
 * Seeded into `Label` rows; LLM auto-labeling may assign only these names
 * (plus any user-created labels attached manually).
 */

export type TaxonomyGroup = "type" | "grader" | "domain" | "traits";

export type TaxonomyLabel = {
  /** Namespaced display name, e.g. `type:eval-critique` */
  name: string;
  group: TaxonomyGroup;
  color: string;
};

/** Distinct chip color per group (hex). */
export const TAXONOMY_GROUP_COLORS: Record<TaxonomyGroup, string> = {
  type: "#2563eb",
  grader: "#c2410c",
  domain: "#0f7a5a",
  traits: "#a16207",
};

const ENTRIES: { group: TaxonomyGroup; slug: string }[] = [
  { group: "type", slug: "benchmark" },
  { group: "type", slug: "eval-critique" },
  { group: "type", slug: "methodology" },
  { group: "type", slug: "leaderboard/news" },
  { group: "grader", slug: "execution" },
  { group: "grader", slug: "simulation" },
  { group: "grader", slug: "rubric-judge" },
  { group: "grader", slug: "label-free" },
  { group: "domain", slug: "code" },
  { group: "domain", slug: "agents" },
  { group: "domain", slug: "reasoning" },
  { group: "domain", slug: "science" },
  { group: "domain", slug: "safety" },
  { group: "domain", slug: "systems" },
  { group: "domain", slug: "retrieval" },
  { group: "domain", slug: "voice/multimodal" },
  { group: "traits", slug: "decomposed-scoring" },
  { group: "traits", slug: "refreshable" },
  { group: "traits", slug: "human-validated" },
];

export const TAXONOMY_LABELS: TaxonomyLabel[] = ENTRIES.map(({ group, slug }) => ({
  group,
  name: `${group}:${slug}`,
  color: TAXONOMY_GROUP_COLORS[group],
}));
