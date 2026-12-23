# Seed corpus — 20 AI evaluation papers

Curated for EvalsPulse chat KB Week 1. All arXiv IDs were **live-verified** via `export.arxiv.org/api/query?id_list=…` on 2026-12-07 (UTC). Prefer real arXiv IDs; drop/flag anything that does not resolve (none of the final 20 failed).

**Local DB presence:** this cloud checkout has **no `dev.db`**. Presence below is therefore **not detectable** here (`unknown — no local DB`). After `npm run ingest`, match on `Item.externalId` / abs URL.

| # | Title | Year | arXiv | URL | Why included | In local DB? |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Language agents achieve superhuman synthesis of scientific knowledge (PaperQA2) | 2024 | `2409.13740` | https://arxiv.org/abs/2409.13740 | Agentic RAG + LitQA2 / citation architecture for our chat KB | unknown — no local DB |
| 2 | Ragas: Automated Evaluation of Retrieval Augmented Generation | 2023 | `2309.15217` | https://arxiv.org/abs/2309.15217 | Foundational RAG *evaluation* metrics (faithfulness, relevancy) | unknown — no local DB |
| 3 | Enabling Large Language Models to Generate Text with Citations (ALCE) | 2023 | `2305.14627` | https://arxiv.org/abs/2305.14627 | Citation generation + attribution evaluation (ALCE) | unknown — no local DB |
| 4 | Lost in the Middle: How Language Models Use Long Contexts | 2023 | `2307.03172` | https://arxiv.org/abs/2307.03172 | Context-position failure mode; informs chunk ordering / evidence design | unknown — no local DB |
| 5 | Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks | 2020 | `2005.11401` | https://arxiv.org/abs/2005.11401 | Foundational RAG paper; baseline for retrieval+generation | unknown — no local DB |
| 6 | Measuring Massive Multitask Language Understanding (MMLU) | 2020 | `2009.03300` | https://arxiv.org/abs/2009.03300 | Canonical multi-task knowledge benchmark | unknown — no local DB |
| 7 | Holistic Evaluation of Language Models (HELM) | 2022 | `2211.09110` | https://arxiv.org/abs/2211.09110 | Holistic eval taxonomy / scenarios; feed already keys on HELM | unknown — no local DB |
| 8 | Beyond the Imitation Game (BIG-bench) | 2022 | `2206.04615` | https://arxiv.org/abs/2206.04615 | Large collaborative capability benchmark suite | unknown — no local DB |
| 9 | Evaluating Large Language Models Trained on Code (HumanEval) | 2021 | `2107.03374` | https://arxiv.org/abs/2107.03374 | Execution-based code eval classic | unknown — no local DB |
| 10 | TruthfulQA: Measuring How Models Mimic Human Falsehoods | 2021 | `2109.07958` | https://arxiv.org/abs/2109.07958 | Truthfulness / hallucination-oriented eval | unknown — no local DB |
| 11 | Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena | 2023 | `2306.05685` | https://arxiv.org/abs/2306.05685 | LLM-as-judge validity + arena methodology | unknown — no local DB |
| 12 | GPQA: A Graduate-Level Google-Proof Q&A Benchmark | 2023 | `2311.12022` | https://arxiv.org/abs/2311.12022 | Hard expert Q&A; contamination / googling resistance | unknown — no local DB |
| 13 | SWE-bench: Can Language Models Resolve Real-World GitHub Issues? | 2023 | `2310.06770` | https://arxiv.org/abs/2310.06770 | Realistic agent/software engineering benchmark | unknown — no local DB |
| 14 | G-Eval: NLG Evaluation using GPT-4 with Better Human Alignment | 2023 | `2303.16634` | https://arxiv.org/abs/2303.16634 | Structured LLM grader protocol | unknown — no local DB |
| 15 | LiveCodeBench: Holistic and Contamination Free Evaluation of LLMs for Code | 2024 | `2403.07974` | https://arxiv.org/abs/2403.07974 | Contamination-aware, live code eval | unknown — no local DB |
| 16 | AgentBench: Evaluating LLMs as Agents | 2023 | `2308.03688` | https://arxiv.org/abs/2308.03688 | Multi-environment agent evaluation | unknown — no local DB |
| 17 | MMLU-Pro: A More Robust and Challenging Multi-Task Language Understanding Benchmark | 2024 | `2406.01574` | https://arxiv.org/abs/2406.01574 | Harder MMLU successor; robustness lessons | unknown — no local DB |
| 18 | ARES: An Automated Evaluation Framework for Retrieval-Augmented Generation Systems | 2023 | `2311.09476` | https://arxiv.org/abs/2311.09476 | Automated RAG system evaluation framework | unknown — no local DB |
| 19 | RewardBench: Evaluating Reward Models for Language Modeling | 2024 | `2403.13787` | https://arxiv.org/abs/2403.13787 | Eval of graders/reward models (maps to `grader:*` taxonomy) | unknown — no local DB |
| 20 | Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations | 2024 | `2411.00640` | https://arxiv.org/abs/2411.00640 | Statistical rigor for eval reporting — core EvalsPulse theme | unknown — no local DB |

## Verification notes

- Candidates that **failed** title-sanity or were off-theme were dropped (e.g. unrelated IDs mistakenly guessed during search).  
- Required theme papers included and verified: PaperQA2, RAGAS, ALCE, Lost in the Middle, Lewis RAG (2020).  
- CRAG (`2406.04744`) and Arena-Hard (`2406.11939`) also resolve and are strong alternates if swapping #18–20.  
- Coordinator rule: **do not treat IDs as gold until live-resolved** — applied here.

## Suggested ingest order (Day 2+)

1. Metadata + abstract rows for all 20 (`contentLevel=abstract_only`).  
2. Full text for PaperQA2, Lost in the Middle, ALCE, RAGAS, Lewis RAG (architecture + citation stack).  
3. Remaining benchmarks as capacity allows.
