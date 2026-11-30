# EvalsPulse

Local-first chronological feed of AI evaluation updates from **arXiv** (papers) and **Google News RSS** (web). Mark items seen, filter by source / unread / **manual labels**, and search titles.

Labels are user-created only (name + optional color) — nothing is auto-tagged on ingest.
A seed script installs a suggested **manual** taxonomy (`type:…`, `grader:…`, `domain:…`, `traits:…`); you still attach labels to items yourself.

Designed so cloud hosting is a deployment swap, not a rewrite.

## Stack

- Next.js (App Router)
- SQLite via Prisma (portable to Postgres)
- Source adapters with a shared ingest pipeline

## Quick start

```bash
npm install
cp .env.example .env   # if needed; defaults to file:./dev.db
npx prisma migrate dev
npm run db:seed        # upsert manual taxonomy labels (no item tagging)
npm run ingest         # pull arXiv + Google News (deduped by URL)
npm run dev            # http://localhost:3000
```

### Labels (manual)

1. Run `npm run db:seed` (or `npx prisma db seed`) to upsert the taxonomy below — creates missing labels only; your custom labels stay.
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

Display names look like `type:eval-critique`. Nothing in ingest or seed assigns these to items.

### Useful scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run db:seed` | Upsert taxonomy labels (manual; no item tagging) |
| `npm run ingest` | Fetch + normalize + dedupe into SQLite |
| `npm run ingest -- arxiv` | Only arXiv |
| `npm run ingest -- google-news` | Only Google News |
| `npm run build` / `npm start` | Production build |

Refresh from the UI calls `POST /api/ingest` (same logic as the CLI).

Optional local cron:

```bash
# every 30 minutes
*/30 * * * * cd /path/to/EvalsPulse && npm run ingest >> /tmp/evalspulse-ingest.log 2>&1
```

## Architecture

```
[arXiv adapter] ──┐
                  ├──► ingest → normalize → dedupe → store → Feed API → Timeline UI
[News RSS adapter]┘
```

- **Adapters** implement `fetchNew()` / `sourceId` / `kind`. New sources never touch the UI.
- **Dedupe** by canonical URL (and stable `sourceId` + `externalId`).
- **Seen state** lives in `ItemState`, separate from immutable item rows.
- **Labels** are `Label` + `ItemLabel` (manual attach/detach only; never assigned on ingest). Taxonomy seed: `npm run db:seed`.
- **Relevance** uses keyword filters on ingest (benchmark, evaluation, MMLU, HELM, …).

## SQLite → Postgres (cloud)

1. In `prisma/schema.prisma`, set `provider = "postgresql"`.
2. Set `DATABASE_URL` to your Postgres connection string (host secret store on Vercel / Fly / Railway / etc.).
3. Run `npx prisma migrate deploy`.
4. Point ingest at a scheduled job (`npm run ingest` or `POST /api/ingest`).

No app rewrite required — same schema shape and adapters.

## Out of scope (v1)

- X / Twitter
- Email, Slack, digests
- Auto-tagging / LLM labels
- LLM summarization / ranking
- Auth / multi-user accounts

## License

MIT
