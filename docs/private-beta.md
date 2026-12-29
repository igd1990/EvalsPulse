# Private beta (local now, cloud later)

## Gate

Set `EVALSPULSE_BETA_CODE` to require an invite. The chat UI asks for the code and sends it on the first question; a cookie keeps the session.

Leave the variable empty for local development.

## Limits and privacy

- Chat and feedback are rate-limited in process (about 30 and 20 requests per minute per client).
- Feedback stores `helpful` and an optional comment. No email or account.
- When a beta code is set, traces redact question text, prompts, and answers unless `EVALSPULSE_STORE_CHAT_QUERIES=true`.
- Structured researcher feedback can be exported with `npm run feedback:export`.

## Deploy

Same app:

```bash
npm install
npx prisma migrate deploy
npm run kb:seed
npm run kb:embed
npm run build
npm start
```

Swap `DATABASE_URL` to Postgres when hosting. Embeddings stay JSON until pgvector is worth the cutover.

Pilot interviews and written findings happen after researchers have a URL. This repo does not send invites by email.
