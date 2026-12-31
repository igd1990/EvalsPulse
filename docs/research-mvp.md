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

## Paper evidence

A fetched arXiv paper is split into paragraphs, tables and figure captions. Each block is scored on what was varied, what was measured and whether it reports a result, and up to 8 passages are kept: findings, tables, the setup, the limitations and the abstract. PDFs give paragraphs only.

Each passage gets a `phenomenonFit`:

- `direct`: it tests what the question asks about
- `broader`: it tests something wider, such as templates that differ in wording as well as formatting
- `adjacent`: it mentions the subject without testing it
- `unrelated`

Direct and broader passages are linked to the rubric question that covers the phenomenon. The sufficiency check, the answer and the verifier all read the same passages, up to 12. An answer that relies on broader evidence states what that evidence cannot show.

Full text without a known open license is used for the answer and not saved. The paper is fetched again when a later question needs it.

## Search order

The original question, a search for the effect it names, and the required rubrics run first. Supporting rubric searches wait until a direct or broader passage is found, then run only while searches, tokens and time remain. Questions that name no effect run them straight away.

EQ02 (metric choice) is supporting when a question asks about one effect on a judge, such as prompt formatting or answer order. It stays required when the question asks about metrics, selection or comparison.

If the evidence covers the effect but another required rubric is still open, the answer gives the main finding and lists that rubric on its own line.

## Registry

- `registry/EQ01.json` … `registry/EQ20.json`
- `npm run registry:check`
- `npm run registry:evidence`

Paper-to-criterion maps start as `unreviewed`.

## Tracing

Every chat turn writes a `ChatTrace` plus ordered `ChatTraceStage` and `ChatTraceCall` rows. The chat page does not show the trace. Each finished turn is also appended to `logs/chat-traces.log` as a readable step-by-step record. Rubric and evidence steps include the criterion question and the reason for required, supported, partial, missing, conflicting, or not applicable. For each fetched paper the log lists its blocks and tables, the passage ranking with reasons, and the findings that were kept or left out. It also shows the `phenomenonFit` of the passages, whether the sufficiency check, the answer and the verifier read the same ones, and each rejected claim with its reason. "Supporting searches" says which ones ran and what stopped the rest. "Time per stage" splits the whole turn by stage, with model calls and tokens. Set `EVALSPULSE_TRACE_DIR` to write the log somewhere else.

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

`npm run check:paper-evidence` follows one paper from its HTML to the prompts, with arXiv and OpenAI stubbed. It needs no key. It shows that the right passages reach each step, not that a real model writes a good answer. Add `-- --offline` to skip the live paper.

`npm run check:central-question` checks the search order, the token limit, the main finding line and the stage times. It needs no key or network.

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
