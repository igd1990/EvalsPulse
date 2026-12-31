# EvalsPulse

Local-first chronological feed of AI evaluation updates from **arXiv** (papers) and **Google News RSS** (web). Mark items seen, filter by source / unread / **labels**, and search titles.

Labels use a seeded taxonomy (`type:…`, `grader:…`, `domain:…`, `traits:…`). After ingest, an OpenAI call assigns taxonomy labels automatically when `OPENAI_API_KEY` is set. Manual attach/detach always wins over auto labels.

Each item stores a **fuller abstract/snippet** plus an optional **AI blurb** (1–2 sentences). The home feed also surfaces **This week** highlights for the current calendar week.

Designed so cloud hosting is a deployment swap, not a rewrite.

## Stack

- Next.js (App Router)
- SQLite via Prisma (portable to Postgres)
- Source adapters with a shared ingest pipeline
- OpenAI chat completions for auto-labeling + short summaries (env-configured; queue later for cloud scale)

## Quick start

```bash
npm install
cp .env.example .env
# Set OPENAI_API_KEY in .env for auto-labeling + AI blurbs (optional)
npx prisma migrate dev
npm run db:seed        # upsert taxonomy labels
npm run ingest         # pull sources, then label + summarize new items (if key set)
npm run label          # backfill auto-labels for older unlabeled items
npm run summarize      # backfill AI blurbs for items missing aiSummarizedAt
npm run dev            # http://localhost:3000
```

### OpenAI auto-labeling + summaries

1. Copy `.env.example` → `.env` and set `OPENAI_API_KEY` (never commit real keys).
2. Optional: `OPENAI_MODEL` (default `gpt-4o-mini`), `LLM_PROVIDER=openai`.
3. Run `npm run ingest` — newly inserted/refreshed items are labeled and summarized in-process after fetch.
4. Run `npm run label` / `npm run summarize` to backfill older rows.

| Env | Required | Default | Purpose |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | for labeling/summaries | — | OpenAI API key |
| `OPENAI_MODEL` | no | `gpt-4o-mini` | Chat model |
| `LLM_PROVIDER` | no | `openai` | Provider pin (openai only) |

Without a key, ingest still works; labeling and AI blurbs are skipped. The UI falls back to a longer truncated abstract with **Show more**. Cloud deploys use the same env vars (platform secrets).

Backfill flags:

```bash
npm run label                 # up to 50 unlabeled items
npm run label -- --limit 10
npm run label -- --force      # re-run LLM (keeps manual ItemLabels)
npm run label -- --id <cuid>

npm run summarize             # up to 50 items missing aiSummarizedAt
npm run summarize -- --limit 10
npm run summarize -- --force  # regenerate blurbs
npm run summarize -- --id <cuid>
```

Auto-label rules:

- Suggestions are **strict JSON** and must be names from the seeded taxonomy only (no freeform tags).
- `ItemLabel.origin` is `auto` or `manual`. Auto never overwrites or deletes manual rows; a user attach upgrades `auto` → `manual`.

### Summaries (abstract + AI blurb)

- **`summary`**: fuller abstract/snippet from the source (up to ~8k chars). Re-ingest refreshes rows that still have the legacy 600-char truncate.
- **`aiSummary`**: optional 1–2 sentence LLM blurb. Shown first in the UI; **Show more** expands the full abstract.
- No key → UI uses a ~420-character sentence-aware truncate of `summary` + Show more.

### Weekly highlights (“This week”)

- Window: **current calendar week, Monday–Sunday** (server local timezone) — not a rolling last-7-days window.
- Shows a count plus up to 5 top picks. Priority: items labeled `type:benchmark` or `type:eval-critique`, else newest.
- Independent of seen / label / search filters (one job: what’s new this week). Source chips still narrow the picks.
- Full chronological timeline stays below and continues to honor all filters.

### Labels (UI + taxonomy)

1. Run `npm run db:seed` (or `npx prisma db seed`) to upsert the taxonomy — creates missing labels only; your custom labels stay.
2. In the **Labels** panel, create extra labels if you want (optional color).
3. On any feed row, click **+ Label** and pick a label (click a chip on the row to remove it).
4. Click label chips in the filter bar to narrow the timeline (combines with source / seen / search). Right-click a filter chip to delete that label.

**Seeded taxonomy** (namespaced `group:slug`; distinct color per group):

| Group | Labels |
| --- | --- |
| `type` | `benchmark`, `eval-critique`, `methodology`, `leaderboard/news` |
| `grader` | `execution`, `simulation`, `rubric-judge`, `label-free` |
| `domain` | `code`, `agents`, `reasoning`, `science`, `safety`, `systems`, `retrieval`, `voice/multimodal` |
| `traits` | `decomposed-scoring`, `refreshable`, `human-validated` |

Display names look like `type:eval-critique`.

### Useful scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run db:seed` | Upsert taxonomy labels (no item tagging by itself) |
| `npm run ingest` | Fetch + normalize + dedupe, refresh short abstracts, then label + summarize |
| `npm run ingest -- arxiv` | Only arXiv |
| `npm run ingest -- google-news` | Only Google News |
| `npm run label` | Backfill LLM auto-labels |
| `npm run summarize` | Backfill LLM short blurbs |
| `npm run build` / `npm start` | Production build |

Refresh from the UI calls `POST /api/ingest` (same logic as the CLI, including label + summarize).

Optional local cron:

```bash
# every 30 minutes
*/30 * * * * cd /path/to/EvalsPulse && npm run ingest >> /tmp/evalspulse-ingest.log 2>&1
```

## Architecture

```
[arXiv adapter] ──┐
                  ├──► ingest → normalize → dedupe → store (fuller summary)
[News RSS adapter]┘         │
                            ├──► OpenAI auto-label (taxonomy only)
                            ├──► OpenAI short blurb (aiSummary)
                            └──► Feed API → This week + Timeline UI
```

- **Adapters** implement `fetchNew()` / `sourceId` / `kind`. New sources never touch the UI.
- **Dedupe** by canonical URL (and stable `sourceId` + `externalId`). Existing rows with truncated summaries are **refreshed** when a fuller abstract arrives.
- **Seen state** lives in `ItemState`, separate from immutable item rows.
- **Labels** are `Label` + `ItemLabel` (`origin`: auto | manual). Taxonomy seed: `npm run db:seed`. LLM assigns after ingest / via `npm run label`.
- **Relevance** uses keyword filters on ingest (benchmark, evaluation, MMLU, HELM, …).

## SQLite → Postgres (cloud)

1. In `prisma/schema.prisma`, set `provider = "postgresql"`.
2. Set `DATABASE_URL` to your Postgres connection string (host secret store on Vercel / Fly / Railway / etc.).
3. Set `OPENAI_API_KEY` (and optional `OPENAI_MODEL`) in the same secret store.
4. Run `npx prisma migrate deploy`.
5. Point ingest at a scheduled job (`npm run ingest` or `POST /api/ingest`).

No app rewrite required — same schema shape, adapters, and env-based OpenAI client.

## Out of scope (v1)

- X / Twitter
- Email, Slack, digests
- Async label/summary queue / workers (in-process after ingest for now)
- Ranking beyond weekly highlight priority labels
- Auth / multi-user accounts

## Research MVP + EvalsPulse Chat

Default chat is the rubric-guided research pipeline. See [`docs/research-mvp.md`](docs/research-mvp.md).

```bash
npm run registry:check
npm run kb:seed
npm run kb:embed
npm run registry:evidence
```

## Chat KB + EvalsPulse Chat

Additive research knowledge base on top of the feed. SQLite stores portable JSON embeddings; Postgres/pgvector is the later host swap, not a second vector product.

```bash
npx prisma migrate dev
npm run kb:seed              # fetch the research seed papers → documents + chunks
npm run kb:embed             # local hash vectors, or OpenAI embeddings if key set
npm run kb:seed -- --limit 5 # smaller smoke run
npm run dev                  # feed at / ; chat at /chat
```

Chat (`POST /api/chat`):

- Hybrid retrieve (lexical + vector) runs **before** any LLM call.
- Follow-ups reuse a session; filters: full-text only, year, arXiv ids.
- Answers use `[n]` citations. Off-corpus questions (for example Selenium setup) are refused.
- Without `OPENAI_API_KEY`, chat returns retrieval-only evidence.
- Optional `EVALSPULSE_BETA_CODE` gates the private beta. Feedback stores helpful/not + a short comment, not an email.
- Traces record the query profile, selected criteria, search calls, evidence matrix, verification, and final answer. Question text is stored locally by default and redacted when a beta code is set unless `EVALSPULSE_STORE_CHAT_QUERIES=true`.

EvalsPulseBench:

```bash
npm run bench:retrieve   # hit@5 against evals/golden.json
npm run bench:ablate     # lexical vs hybrid
npm run bench:generate   # answer/refuse + citation-index checks
npm run bench:export     # JSONL for ai_qual_evals
```

Docs:

- [`docs/chat-mvp-day1-audit.md`](docs/chat-mvp-day1-audit.md)
- [`docs/document-schema-draft.md`](docs/document-schema-draft.md)
- [`docs/chat-mvp-plan-notes.md`](docs/chat-mvp-plan-notes.md)
- [`docs/chat-mvp-implementation.md`](docs/chat-mvp-implementation.md)
- [`docs/ai-qual-evals-bridge.md`](docs/ai-qual-evals-bridge.md)
- [`docs/private-beta.md`](docs/private-beta.md)
- [`research/seed-corpus-20.md`](research/seed-corpus-20.md)
- [`research/paperqa2.md`](research/paperqa2.md)

## License

MIT License. Copyright (c) 2026 Indraroop Ghosh Dastidar.
