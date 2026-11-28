# EvalsPulse

Local-first chronological feed of AI evaluation updates from **arXiv** (papers) and **Google News RSS** (web). Mark items seen, filter by source / unread, and search titles.

Designed so cloud hosting is a deployment swap, not a rewrite.

## Stack

- Next.js (App Router)
- SQLite via Prisma (portable to Postgres)
- Source adapters with a shared ingest pipeline

## Quick start

```bash
npm install
cp .env.example .env   # if needed; defaults to file:./dev.db
npx prisma migrate dev --name init
npm run ingest         # pull arXiv + Google News (deduped by URL)
npm run dev            # http://localhost:3000
```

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
- LLM summarization / ranking
- Auth / multi-user accounts

## License

MIT
