# EvalsPulse Chat — implementation status

Local-first chat MVP on top of the feed. Scope follows the plan evaluation: arXiv seed corpus, SQLite now, portable embeddings, retrieval before generation.

## Week 1 — knowledge base

- `ResearchDocument` + `DocumentChunk`
- 20 curated arXiv papers (`npm run kb:seed`)
- Paragraph chunker; ar5iv full text when available
- Embeddings on chunks (`embeddingJson`, `embeddingModel`)
- Hybrid retrieve: lexical score fused with vector cosine via reciprocal rank

## Week 2 — chat

- `POST /api/chat` grounded generation with `[n]` citations
- Follow-up rewrite from session history
- Filters: full text, year, arXiv ids
- Claim extraction + citation-index check
- Feedback + traces
- Off-domain refusal

## Week 3 — EvalsPulseBench

- `evals/golden.json` (20 in-corpus + 1 off-corpus)
- Retrieval hit@5, lexical vs hybrid ablation
- Generation/refuse + citation checks
- `evals/ai_qual_export.jsonl` bridge

## Week 4 — private beta (local)

- Optional invite code, rate limits, query redaction
- Deploy remains a host swap (`npm run build && npm start`)
- Interviews and pilot findings are operator work after a hosted URL exists
