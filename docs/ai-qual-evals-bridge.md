# ai_qual_evals bridge

EvalsPulseBench exports golden questions as JSONL for qualitative comparison against a general-purpose assistant.

```bash
npm run bench:export
```

Each row:

```json
{"id":"ragas-metrics","query":"...","expected_sources":["2309.15217"],"rubric":"..."}
```

Run the same `query` against EvalsPulse Chat (`POST /api/chat`) and a baseline model. Score:

1. Did the answer cite the expected arXiv id?
2. Did it refuse the off-corpus Selenium item?
3. Are `[n]` markers inside the citation list?

This is the Week 3 success metric: preference on evaluation questions, not vibes.
