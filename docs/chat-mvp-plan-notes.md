# Chat MVP plan — adoption notes (Day 1)

Aligned with coordinator evaluation of the 30-day plan (`Adopt with scope edits`). Full evaluation lives in the Project store; this is the **in-repo** keep/change summary for the branch.

## Keep

| Theme | Why |
| --- | --- |
| Hypothesis: beat generic ChatGPT on eval questions | Forces measurable Week 3 comparison |
| Retrieval before generation | Week 1 exit = good chunks, not clever prompts |
| Build on the feed | Reuse adapters / ingest / labels; timeline stays discovery |
| Stack conservatism | Next.js + Prisma; Postgres/pgvector later — no extra vector product |
| PaperQA2-first reading | Architecture + citation protocol (`research/paperqa2.md`) |
| Defer fine-tuning / multi-agent / enterprise dashboards | Correct postponement |
| `ai_qual_evals` bridge in Week 3 | Two-repo payoff |

## Change (scope edits)

| Plan default | Day 1 decision |
| --- | --- |
| Broad Week 1 sources (ACL / OpenReview / …) | **P0 = arXiv only** (existing adapter). ACL/OpenReview = stretch / Week 2+ |
| Early Postgres + pgvector | Design document/chunk schema on **current SQLite/Prisma**; vectors when embeddings land |
| Python-heavy PDF stack Day 1 | **Python later if needed** for PDF; TS owns API/retrieval first |
| Feed Phase 2 (structured cards, feed semantic dedupe) as primary | **Deprioritized**; KB hygiene owns duplicate/primary-source awareness |
| Large multi-venue corpus Week 1 | **20 curated papers** (`research/seed-corpus-20.md`) |
| Trust reading-list IDs | **Live-verify** arXiv/DOI before treating as gold |

## Day 1 → Day 2 handoff

- Audit: `docs/chat-mvp-day1-audit.md`  
- Schema draft: `docs/document-schema-draft.md` (no migration yet)  
- Seed list verified: `research/seed-corpus-20.md`  
- PaperQA2 notes: `research/paperqa2.md`  
- Next: additive Prisma models + abstract-level seed ingest; full text for a small subset before chat UI
