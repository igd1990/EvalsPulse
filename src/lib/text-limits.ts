/** Cap stored source abstract/snippet length (chars). arXiv abstracts fit well under this. */
export const SUMMARY_STORE_MAX = 8000;

/** Legacy ingest truncated at 600 — treat that as a signal to refresh. */
export const LEGACY_SUMMARY_TRUNCATE = 600;

/** Truncate source text for UI when no AI blurb exists. Prefer sentence boundary. */
export function truncateSummary(
  text: string,
  maxChars = 420,
): { blurb: string; truncated: boolean } {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) {
    return { blurb: cleaned, truncated: false };
  }

  const slice = cleaned.slice(0, maxChars);
  const sentenceEnd = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf("! "),
  );
  const cut =
    sentenceEnd > maxChars * 0.45 ? slice.slice(0, sentenceEnd + 1) : slice;
  return {
    blurb: cut.trimEnd().replace(/[,:;–—-]+$/, "") + "…",
    truncated: true,
  };
}
