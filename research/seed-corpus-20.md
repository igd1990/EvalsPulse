# Seed corpus — research MVP

Retargeted from the earlier benchmark-heavy chat corpus to papers on LLM-as-judge reliability, rubric evaluation, metrics, bias, uncertainty, and hallucination detection.

Live checks during planning used arXiv abs pages for the new anchors. Older IDs that remain were previously live-verified.

| # | Title | Year | arXiv | Why included |
| --- | --- | --- | --- | --- |
| 1 | Evaluating Large Language Models at Evaluating Instruction Following (LLMBar) | 2023 | `2310.07641` | Superficial cues, adversarial judge cases, objective ground truth |
| 2 | Agreement Metrics for LLM-as-Judge Evaluation: What to Report and Why | 2026 | `2606.00093` | Metric selection, abstention, aggregation, comparability |
| 3 | RAGTruth | 2024 | `2401.00396` | Hallucination labels and detector evaluation |
| 4 | PaperQA2 | 2024 | `2409.13740` | Scientific retrieval and citation |
| 5 | Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena | 2023 | `2306.05685` | Judge agreement and bias |
| 6 | G-Eval | 2023 | `2303.16634` | Structured LLM grader protocol |
| 7 | Adding Error Bars to Evals | 2024 | `2411.00640` | Statistical uncertainty |
| 8 | TruthfulQA | 2021 | `2109.07958` | Falsehood-oriented evaluation |
| 9 | Ragas | 2023 | `2309.15217` | RAG evaluation metrics |
| 10 | Trust or Escalate | 2024 | `2407.18370` | Confidence, selective evaluation, escalation |
| 11 | Self-RAG | 2023 | `2310.11511` | Retrieval and critique |
| 12 | ResearchQA | 2025 | `2509.00496` | Rubric coverage for research answers |
| 13 | ALCE | 2023 | `2305.14627` | Citation attribution |
| 14 | ARES | 2023 | `2311.09476` | Automated RAG evaluation |
| 15 | RewardBench | 2024 | `2403.13787` | Grader / reward-model evaluation |
| 16 | Lost in the Middle | 2023 | `2307.03172` | Evidence-position failure mode |

Reading-list papers that inform design, but are not the month-one runtime: DuMate-DeepResearch `2606.07299`, AutoSciRub `2608.31076`, RubricRanker `2608.03527`, RubricEM `2605.10899`.
