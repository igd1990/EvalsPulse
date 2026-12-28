# EvalsPulse Research MVP

Default `/chat` now runs the rubric-guided pipeline (configuration F). Underspecified domain questions ask for the evaluation target before retrieval. A failed final verification returns supported claims and unresolved gaps.

The pipeline stages are:

1. Query understanding
2. Dynamic rubric selection, then freeze
3. Criterion-specific retrieval
4. Evidence matrix and required-gap search
5. Grounded synthesis
6. Independent verification and at most one revision

Configuration B, conventional RAG, remains available with `pipeline: "B"` for ablations.

## Registry

- `registry/EQ01.json` … `registry/EQ20.json`
- `npm run registry:check`
- `npm run registry:evidence`

Paper-to-criterion maps start as `unreviewed`.

## Tracing

Every chat turn writes a `ChatTrace` plus ordered `ChatTraceStage` and `ChatTraceCall` rows. The chat page does not show the trace. Each finished turn is also appended to `logs/chat-traces.log` as a readable step-by-step record. Rubric and evidence steps include the criterion question and the reason for required, supported, partial, missing, conflicting, or not applicable.

`GET /api/chat/traces?sessionId=…` lists traces. `GET /api/chat/traces?traceId=…` returns one full trace.

When a beta code is set and `EVALSPULSE_STORE_CHAT_QUERIES` is not true, question text, prompts, and answers are redacted.

## Benchmarks

```bash
npm run kb:seed
npm run kb:embed
npm run bench:selector
npm run bench:retrieve
npm run bench:research -- --limit 5
npm run bench:experiments -- --limit 5
npm run bench:failures
npm run feedback:export
```

The 50-query research benchmark lives in `datasets/`. The older paper-recall cases remain in `evals/golden.json` as a retrieval regression check.

## Local experiment snapshot

These numbers are from a retrieval-only run with no `OPENAI_API_KEY`. Selector and heuristic retrieval still run. Grounded generation and the independent LLM verifier need a key.

| Pipeline | n | Rubric recall | Evidence recall | Latency ms |
| --- | ---: | ---: | ---: | ---: |
| A | 50 | 0.000 | 0.000 | 0 |
| B | 50 | 0.000 | 0.840 | 56 |
| C | 50 | 1.000 | 0.830 | 54 |
| D | 50 | 0.793 | 0.830 | 55 |
| E | 50 | 0.793 | 0.820 | 596 |
| F | 50 | 0.793 | 0.790 | 448 |
| G | 50 | 0.000 | 0.860 | 261 |

G scores rubric recall against registry gold IDs, so generated `G01` criteria do not match those labels. Configuration C marks all 20 registry questions required, which raises recall and lowers precision. The prioritized miss list is in `docs/system-failures.md`.

Human preference studies and inviting 5-10 researchers remain operator work after a hosted URL exists.
