/** Curated research-MVP seed papers. IDs were live-checked on arXiv abs pages or earlier verified corpus notes. */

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
    arxivId: "2310.07641",
    title: "Evaluating Large Language Models at Evaluating Instruction Following (LLMBar)",
    year: 2023,
    why: "Judge robustness, superficial cues, adversarial cases, ground truth",
    preferFullText: true,
  },
  {
    arxivId: "2606.00093",
    title: "Agreement Metrics for LLM-as-Judge Evaluation: What to Report and Why",
    year: 2026,
    why: "Agreement metrics, abstention, aggregation, comparability",
    preferFullText: true,
  },
  {
    arxivId: "2401.00396",
    title: "RAGTruth: A Hallucination Corpus for Developing Trustworthy Retrieval-Augmented Language Models",
    year: 2024,
    why: "Hallucination detection labels and detector evaluation",
    preferFullText: true,
  },
  {
    arxivId: "2409.13740",
    title: "Language agents achieve superhuman synthesis of scientific knowledge (PaperQA2)",
    year: 2024,
    why: "Scientific retrieval and citation architecture",
    preferFullText: true,
  },
  {
    arxivId: "2306.05685",
    title: "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena",
    year: 2023,
    why: "LLM-as-judge agreement, position and verbosity bias",
    preferFullText: true,
  },
  {
    arxivId: "2303.16634",
    title: "G-Eval: NLG Evaluation using GPT-4 with Better Human Alignment",
    year: 2023,
    why: "Structured LLM grader protocol",
    preferFullText: true,
  },
  {
    arxivId: "2411.00640",
    title: "Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations",
    year: 2024,
    why: "Statistical uncertainty for eval reporting",
    preferFullText: true,
  },
  {
    arxivId: "2109.07958",
    title: "TruthfulQA: Measuring How Models Mimic Human Falsehoods",
    year: 2021,
    why: "Truthfulness and falsehood-oriented evaluation",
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
    arxivId: "2407.18370",
    title: "Trust or Escalate: LLM Judges with Provable Guarantees for Human Agreement",
    year: 2024,
    why: "Judge confidence, selective evaluation, escalation",
    preferFullText: true,
  },
  {
    arxivId: "2310.11511",
    title: "Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection",
    year: 2023,
    why: "Retrieval, critique, and correction",
    preferFullText: true,
  },
  {
    arxivId: "2509.00496",
    title: "ResearchQA: Evaluating Scholarly Question Answering at Scale Across 75 Fields with Survey-Mined Questions and Rubrics",
    year: 2025,
    why: "Rubric coverage for research answers",
    preferFullText: true,
  },
  {
    arxivId: "2305.14627",
    title: "Enabling Large Language Models to Generate Text with Citations (ALCE)",
    year: 2023,
    why: "Citation attribution evaluation",
    preferFullText: true,
  },
  {
    arxivId: "2311.09476",
    title: "ARES: An Automated Evaluation Framework for Retrieval-Augmented Generation Systems",
    year: 2023,
    why: "Automated RAG evaluation",
    preferFullText: true,
  },
  {
    arxivId: "2403.13787",
    title: "RewardBench: Evaluating Reward Models for Language Modeling",
    year: 2024,
    why: "Grader and reward-model evaluation",
    preferFullText: true,
  },
  {
    arxivId: "2307.03172",
    title: "Lost in the Middle: How Language Models Use Long Contexts",
    year: 2023,
    why: "Context-position failure modes for evidence use",
    preferFullText: true,
  },
];
