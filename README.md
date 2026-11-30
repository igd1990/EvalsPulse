# EvalsPulse

Local-first chronological feed of AI evaluation updates from **arXiv** (papers) and **Google News RSS** (web). Mark items seen, filter by source / unread / **manual labels**, and search titles.

Labels are user-created only (name + optional color) — nothing is auto-tagged on ingest.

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
npm run ingest         # pull arXiv + Google News (deduped by URL)
npm run dev            # http://localhost:3000
```

### Labels (manual)

1. In the **Labels** panel, enter a name (optional color) and click **Create**.
2. On any feed row, click **+ Label** and pick a label (click a chip on the row to remove it).
3. Click label chips in the filter bar to narrow the timeline (combines with source / seen / search). Right-click a filter chip to delete that label.

### Useful scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server |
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
- **Labels** are `Label` + `ItemLabel` (manual attach/detach only; never assigned on ingest).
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
