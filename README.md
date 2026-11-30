# EvalsPulse

Local-first chronological feed of AI evaluation updates from **arXiv** (papers) and **Google News RSS** (web). Mark items seen, filter by source / unread / **labels**, and search titles.

Labels use a seeded taxonomy (`type:…`, `grader:…`, `domain:…`, `traits:…`). After ingest, an OpenAI call assigns taxonomy labels automatically when `OPENAI_API_KEY` is set. Manual attach/detach always wins over auto labels.

Designed so cloud hosting is a deployment swap, not a rewrite.

## Stack

- Next.js (App Router)
- SQLite via Prisma (portable to Postgres)
- Source adapters with a shared ingest pipeline
- OpenAI chat completions for auto-labeling (env-configured; queue later for cloud scale)

## Quick start

```bash
npm install
cp .env.example .env
# Set OPENAI_API_KEY in .env for auto-labeling (optional until you want labels)
npx prisma migrate dev
npm run db:seed        # upsert taxonomy labels
npm run ingest         # pull sources, then auto-label new items (if key set)
npm run label          # backfill auto-labels for older unlabeled items
npm run dev            # http://localhost:3000
```

### OpenAI auto-labeling

1. Copy `.env.example` → `.env` and set `OPENAI_API_KEY` (never commit real keys).
2. Optional: `OPENAI_MODEL` (default `gpt-4o-mini`), `LLM_PROVIDER=openai`.
3. Run `npm run ingest` — newly inserted items are labeled in-process after fetch.
4. Run `npm run label` to backfill items that still have `autoLabeledAt` unset.

| Env | Required | Default | Purpose |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | for labeling | — | OpenAI API key |
| `OPENAI_MODEL` | no | `gpt-4o-mini` | Chat model |
| `LLM_PROVIDER` | no | `openai` | Provider pin (openai only) |

Without a key, ingest still works; labeling is skipped. Cloud deploys use the same env vars (platform secrets) — client code is identical; a job queue can replace in-process calls later.

Backfill flags:

```bash
npm run label                 # up to 50 unlabeled items
npm run label -- --limit 10
npm run label -- --force      # re-run LLM (keeps manual ItemLabels)
npm run label -- --id <cuid>
```

Auto-label rules:

- Suggestions are **strict JSON** and must be names from the seeded taxonomy only (no freeform tags).
- `ItemLabel.origin` is `auto` or `manual`. Auto never overwrites or deletes manual rows; a user attach upgrades `auto` → `manual`.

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
| `npm run ingest` | Fetch + normalize + dedupe, then auto-label new items |
| `npm run ingest -- arxiv` | Only arXiv |
| `npm run ingest -- google-news` | Only Google News |
| `npm run label` | Backfill LLM auto-labels |
| `npm run build` / `npm start` | Production build |

Refresh from the UI calls `POST /api/ingest` (same logic as the CLI, including auto-label).

Optional local cron:

```bash
# every 30 minutes
*/30 * * * * cd /path/to/EvalsPulse && npm run ingest >> /tmp/evalspulse-ingest.log 2>&1
```

## Architecture

```
[arXiv adapter] ──┐
                  ├──► ingest → normalize → dedupe → store
[News RSS adapter]┘         │
                            └──► OpenAI auto-label (taxonomy only) → Feed API → Timeline UI
```

- **Adapters** implement `fetchNew()` / `sourceId` / `kind`. New sources never touch the UI.
- **Dedupe** by canonical URL (and stable `sourceId` + `externalId`).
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
- Async label queue / workers (in-process after ingest for now)
- LLM summarization / ranking
- Auth / multi-user accounts

## License

MIT
