/** Curated Week 1 seed papers (live-verified arXiv IDs). */

export type SeedPaper = {
  arxivId: string;
  title: string;
  year: number;
  why: string;
  /** Prefer fuller HTML body when fetching (still falls back to abstract). */
  preferFullText?: boolean;
};

export const SEED_CORPUS: SeedPaper[] = [
  {
    arxivId: "2409.13740",
    title: "Language agents achieve superhuman synthesis of scientific knowledge (PaperQA2)",
    year: 2024,
    why: "Agentic RAG + LitQA2 / citation architecture",
    preferFullText: true,
  },
  {
    arxivId: "2309.15217",
    title: "Ragas: Automated Evaluation of Retrieval Augmented Generation",
    year: 2023,
    why: "RAG evaluation metrics",
    preferFullText: true,
  },
  {
    arxivId: "2305.14627",
    title: "Enabling Large Language Models to Generate Text with Citations (ALCE)",
    year: 2023,
    why: "Citation generation + attribution evaluation",
    preferFullText: true,
  },
  {
    arxivId: "2307.03172",
    title: "Lost in the Middle: How Language Models Use Long Contexts",
    year: 2023,
    why: "Context-position failure modes for evidence design",
    preferFullText: true,
  },
  {
    arxivId: "2005.11401",
    title: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
    year: 2020,
    why: "Foundational RAG paper",
    preferFullText: true,
  },
  {
    arxivId: "2009.03300",
    title: "Measuring Massive Multitask Language Understanding (MMLU)",
    year: 2020,
    why: "Canonical multi-task knowledge benchmark",
  },
  {
    arxivId: "2211.09110",
    title: "Holistic Evaluation of Language Models (HELM)",
    year: 2022,
    why: "Holistic eval taxonomy",
  },
  {
    arxivId: "2206.04615",
    title: "Beyond the Imitation Game (BIG-bench)",
    year: 2022,
    why: "Collaborative capability benchmark suite",
  },
  {
    arxivId: "2107.03374",
    title: "Evaluating Large Language Models Trained on Code (HumanEval)",
    year: 2021,
    why: "Execution-based code eval",
  },
  {
    arxivId: "2109.07958",
    title: "TruthfulQA: Measuring How Models Mimic Human Falsehoods",
    year: 2021,
    why: "Truthfulness / hallucination-oriented eval",
  },
  {
    arxivId: "2306.05685",
    title: "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena",
    year: 2023,
    why: "LLM-as-judge methodology",
  },
  {
    arxivId: "2311.12022",
    title: "GPQA: A Graduate-Level Google-Proof Q&A Benchmark",
    year: 2023,
    why: "Hard expert Q&A benchmark",
  },
  {
    arxivId: "2310.06770",
    title: "SWE-bench: Can Language Models Resolve Real-World GitHub Issues?",
    year: 2023,
    why: "Software engineering agent benchmark",
  },
  {
    arxivId: "2303.16634",
    title: "G-Eval: NLG Evaluation using GPT-4 with Better Human Alignment",
    year: 2023,
    why: "Structured LLM grader protocol",
  },
  {
    arxivId: "2403.07974",
    title: "LiveCodeBench: Holistic and Contamination Free Evaluation of LLMs for Code",
    year: 2024,
    why: "Contamination-aware code eval",
  },
  {
    arxivId: "2308.03688",
    title: "AgentBench: Evaluating LLMs as Agents",
    year: 2023,
    why: "Multi-environment agent evaluation",
  },
  {
    arxivId: "2406.01574",
    title: "MMLU-Pro: A More Robust and Challenging Multi-Task Language Understanding Benchmark",
    year: 2024,
    why: "Harder MMLU successor",
  },
  {
    arxivId: "2311.09476",
    title: "ARES: An Automated Evaluation Framework for Retrieval-Augmented Generation Systems",
    year: 2023,
    why: "Automated RAG system evaluation",
  },
  {
    arxivId: "2403.13787",
    title: "RewardBench: Evaluating Reward Models for Language Modeling",
    year: 2024,
    why: "Reward / grader model evaluation",
  },
  {
    arxivId: "2411.00640",
    title: "Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations",
    year: 2024,
    why: "Statistical rigor for eval reporting",
  },
];
