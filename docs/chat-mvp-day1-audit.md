# Day 1 audit — EvalsPulse chat KB readiness

Date: 2026-12-07 (America/New_York)  
Branch: `feature/evals-chat`  
Codebase inspected: `main` @ `ff82564` (PR #1)

## Summary

EvalsPulse today is a **discovery feed**, not a research KB. Ingest pulls **arXiv abstracts** and **Google News RSS snippets**, stores them as `Item` rows (SQLite via Prisma), then optionally auto-labels and AI-summarizes. **No full paper text, PDFs, embeddings, or chat** exist yet. Day 2+ should extend schema without breaking the feed.

---

## 1. Current sources and ingestion

### Adapters (`src/lib/sources/`)

| Source ID | Kind | Remote | What is fetched |
| --- | --- | --- | --- |
| `arxiv` | `arxiv` | Atom API `export.arxiv.org/api/query` | Title, abstract (`summary`), abs URL, categories, published date |
| `google-news` | `rss` | Google News RSS search (7-day window) | Title, link, content snippet, pub date |

Registry: `src/lib/sources/index.ts` exports `[arxivAdapter, googleNewsAdapter]`.

**arXiv query** (eval-skewed): `cs.AI|CL|LG` plus title/abstract keywords (`evaluat`, `benchmark`, `leaderboard`, `MMLU`, `HELM`), `max_results=40`, newest first. Post-filter via `isEvalsRelevant()` (`src/lib/relevance.ts`).

**Google News query**: phrases like `"AI evaluation"`, `"LLM benchmark"`, MMLU/HELM, etc., `when:7d`. Same relevance filter.

### Ingest mechanisms

| Path | Entry | Behavior |
| --- | --- | --- |
| CLI | `npm run ingest` → `scripts/ingest.ts` | `runIngestAndLabel()` |
| HTTP | `POST /api/ingest` | Same pipeline; optional `?source=` |
| Cron | Documented optional local cron every 30m | Same CLI |

Pipeline (`src/lib/ingest.ts`):

1. Upsert `Source` rows for each adapter  
2. `adapter.fetchNew()` → `NormalizedItem[]`  
3. Dedupe / upsert (see §5)  
4. Auto-label + AI-summarize newly inserted/refreshed IDs (if `OPENAI_API_KEY`)

**No** ACL Anthology, OpenReview, PDF download, HTML full-text, or Python extractors in-tree.

---

## 2. Database schema (Prisma / SQLite)

File: `prisma/schema.prisma`  
Provider today: **SQLite** (`DATABASE_URL=file:./dev.db`). Comments note Postgres swap for cloud.

### Models

| Model | Role |
| --- | --- |
| `Source` | Adapter registry: `id`, `name`, `kind` (`arxiv` \| `rss`), `config` JSON string |
| `Item` | Feed fact: `externalId`, `title`, `url` (unique), `summary`, `aiSummary`, timestamps, `tags` JSON string, `autoLabeledAt`, `aiSummarizedAt` |
| `ItemState` | Per-item seen (`seenAt`) |
| `Label` / `ItemLabel` | Taxonomy + assignments; `origin` = `auto` \| `manual` |

Uniques: `Item.url`; `@@unique([sourceId, externalId])`. Indexes on `publishedAt`, `autoLabeledAt`, `aiSummarizedAt`.

Migrations under `prisma/migrations/` (init → labels → auto-labels → `aiSummary`). **No** `Document`, `DocumentChunk`, embedding, or vector tables.

This checkout has **no local `dev.db`**, so presence of seed papers in DB cannot be checked live (see `research/seed-corpus-20.md`).

---

## 3. Abstract vs full text

| Field | Content |
| --- | --- |
| `Item.summary` | Source abstract (arXiv) or RSS snippet (news), capped at `SUMMARY_STORE_MAX` = **8000** chars (`src/lib/text-limits.ts`) |
| `Item.aiSummary` | Optional 1–2 sentence LLM blurb from `summary` only |
| Full PDF / HTML body | **Not stored** |
| Structured authors / DOI / venue | **Not stored** (arXiv id lives in `externalId` + abs `url` only) |

Re-ingest can **refresh** a short legacy `summary` (≤600 chars) when a longer abstract arrives; clearing `aiSummary` so it can be regenerated.

**Implication for chat KB:** feed `Item` is metadata + abstract. Full-text corpus needs new `Document` / `DocumentChunk` (or equivalent) tables; optional `itemId` join for papers that also appear in the feed.

---

## 4. Duplicates and secondary reporting

### Dedupe today

1. **Canonical URL** (`canonicalizeUrl`): strip hash, common UTM params, trailing slash → unique on `Item.url`. First writer wins; later fetches skip unless summary refresh.  
2. **`(sourceId, externalId)`**: arXiv uses versionless arXiv id; news uses GUID or canonical link.  
3. Unique-constraint races → treat as skip.

### Gaps / secondary patterns

| Pattern | Behavior today |
| --- | --- |
| Same paper, different URL forms | Mostly handled for arXiv abs URLs (version stripped). PDF vs abs, DOI, or HTML mirrors would be **separate Items** if ever ingested. |
| News about a paper vs the paper | **Separate Items** (different sources/URLs). No primary-source link, citation graph, or “covers arXiv:X” field. |
| Duplicate news articles | Different publisher links → duplicates. No title clustering / semantic dedupe. |
| arXiv revisions | Version stripped from `externalId` / abs URL → one row per paper id; abstract may refresh. |
| Cross-source same story | No merge; feed shows both. |

**KB recommendation:** treat arXiv (or DOI) as primary document identity; news as `secondary_report` / feed-only unless curated into the KB with an explicit `aboutDocumentId`.

---

## 5. Risks for Week 1 chat work

1. **Corpus depth** — Abstracts alone will fail LitQA-style / PaperQA-style body questions (PaperQA2 LitQA2 explicitly requires body-only answers).  
2. **Permissions** — arXiv PDF/HTML is generally usable for research; news full text often is not. Keep news out of the KB P0.  
3. **SQLite + embeddings** — Fine for Day 1–4 schema design; pgvector/Postgres when embeddings land (not Day 1).  
4. **Python PDF path** — Prefer optional later job (Grobid/Docling-class); keep TypeScript ingest/API unless PaperQA2 reuse clearly wins.  
5. **ID hygiene** — Seed / gold lists must resolve via live arXiv/DOI fetch (see seed corpus verification).  
6. **Relevance filter** — Keyword gate may drop useful eval methodology papers that avoid “benchmark/evaluat” phrasing; curated seed bypasses this for KB.

---

## 6. Recommended Day 2 schema decisions

Align with `docs/document-schema-draft.md`:

1. Add **`ResearchDocument`** (+ optional join to `Item`) without changing feed `Item` semantics.  
2. Add **`DocumentChunk`** with `chunkIndex`, `sectionPath`, `text`, `tokenCount`, `extractionQuality`, `contentHash`; defer embedding columns until Day 5.  
3. Store **`arxivId` / `doi` / `version` / `ingestedAt` / `sourcePermission`** on documents.  
4. Mark Google News as **feed-only**; do not auto-promote to documents.  
5. Keep Week 1 P0 = **curated arXiv full text (where permitted)**; ACL/OpenReview stretch later.  
6. No production migration on Day 1 — draft only; first migration when seed ingest lands.

---

## Checklist map

| Day 1 item | Status |
| --- | --- |
| Sources / ingest identified | Done (§1) |
| Schema inspected | Done (§2) |
| Abstract vs full text | Done (§3) — abstracts/snippets only |
| Duplicate / secondary patterns | Done (§4) |
| Risks + Day 2 decisions | Done (§5–6) |
