# PaperQA2 reading notes

Sources read (2026-12-07, America/New_York):

- Paper: https://arxiv.org/abs/2409.13740 — abstract + HTML/full text via ar5iv  
- Repo skim: https://github.com/Future-House/paper-qa (README algorithm, Docs/evidence flow)

---

## TARGET

Build a literature agent that can **search, evidence-gather, and answer** over scientific papers with **cited** outputs — and beat or match experts on realistic tasks (QA over full literature, Wikipedia-style summarization, contradiction detection), not toy abstract-only benchmarks.

For EvalsPulse: a **retrieval-first eval knowledge base** that answers “how should we evaluate X?” with grounded citations better than generic ChatGPT.

## EVALUATOR

- **LitQA2**: expert-written MCQ; answers live in **paper body, not abstract**; DOI attribution checked; allows “insufficient information.” Metrics: precision (when answered), accuracy (all questions), DOI recall by pipeline stage.  
- **Human baseline**: PhD / PhD-track annotators with full internet + institutional paper access and cash incentives.  
- **WikiCrow**: blind human grading of statements as cited+supported / missing citation / cited+unsupported vs matched Wikipedia gene articles.  
- **ContraCrow / ContraDetect**: Likert-scored contradiction detection; ROC/AUC; expert validation of model-flagged contradictions; separate “detection” task without model reasoning.

## SIGNAL

- PaperQA2 LitQA2: ~85% precision, ~66% accuracy; humans ~74% precision, ~68% accuracy → **superhuman precision**, parity on accuracy.  
- Agentic search + citation traversal improve recall; non-agentic hardcoded pipelines lose accuracy.  
- **RCS** (LLM re-rank + contextual summarization) critical vs raw chunk dump; weak LLMs for RCS can *hurt*.  
- WikiCrow: fewer unsupported / uncited statements than Wikipedia on matched sample.  
- ContraCrow: ~2.34 contradictions/paper (threshold 8); ~70% human-validated → lower bound ~1.64 validated contradictions/paper.

## PROTOCOL

Default PaperQA2 tool loop (paper + `paper-qa` README):

1. **Paper Search** — LLM keyword query → candidate papers → parse (Grobid) → chunk/embed into state.  
2. **Gather Evidence** — dense top‑k retrieval → **RCS** (summarize + relevance score; inject citation/journal metadata) → keep ranked evidence in agent state.  
3. **Generate Answer** — LLM answer from top evidence summaries with in-text citations.  
4. **Citation Traversal** (PaperQA2) — walk citers/citees as hierarchical index; optional repeat search.

Open-source package: agentic or manual `Docs` API; embeddings (default OpenAI) + Numpy (or Qdrant); evidence_k / summary LLM configurable; citations tied to **chunks** (with page hints).

## FAILURE ATTRIBUTION

| Failure | Paper / repo lesson |
| --- | --- |
| Abstract-only or fixed-corpus benchmarks | Overstate readiness; LitQA2 forces full-text + open corpus. |
| Raw RAG without RCS | Irrelevant chunks poison context; Lost-in-the-Middle risk rises. |
| Weak summarizer model for RCS | Ablations: small models degrade vs no RCS. |
| No agentic re-search | Lower recall; agent returns for another keyword pass. |
| Parser issues | LitQA2 insensitive (single body span); tables/summarization need better parsing. |
| Overconfident contradiction scores | Humans correlate with each other more than with ContraCrow; calibration needed. |
| Cost/latency | High relative to shallow commercial RAG; still cheap vs human experts. |

## FEEDBACK

- Prefer **evidence objects** (scored contextual summaries + citation metadata) over dumping raw chunks into the final prompt.  
- Track **stage-wise recall** (search → top‑k → RCS → attribution) for debugging.  
- Allow **refuse / insufficient information** as a first-class outcome.  
- Separate **validation** (given model evidence) from **detection** (open-ended) when judging systems.  
- Rebuild indexes when chunker/parser/embedding model changes (`chunkerVersion`, content hashes).

## ARCHITECTURE

Reusable pieces for EvalsPulse:

```
Query → (optional agent) Paper/doc select → Chunk retrieve → RCS evidence → Cited answer
```

- **Document store** + **chunk store** (see `docs/document-schema-draft.md`)  
- Vector index later (pgvector); start with curated corpus + lexical/dense hybrid as needed  
- Citation format: document key + chunk/section/page  
- Metadata in retrieval path (year, venue, arXiv id) — PaperQA2 injects citation counts/journal into RCS  
- Do **not** require full PaperQA2 Python stack Day 1; steal the **protocol**, implement in Next.js API unless reuse clearly wins after PDF pain

## LIMITATIONS

- Optimized for scientific PDF literature; eval blogs/news need different permission + quality rules.  
- Expensive multi-call agent vs single-shot RAG.  
- Biology-heavy evaluation story (LitQA2 / WikiCrow / ContraCrow); transfer to AI-evals corpus must be re-measured.  
- Still hallucinates / mis-attributes; RCS reduces but does not eliminate errors.  
- Open-source `paper-qa` defaults assume local PDF folders + API keys (OpenAI, ideally Crossref/S2 for metadata).

## EVALSPULSE APPLICATION

1. **Week 1 P0:** curated arXiv **full text** for seed papers — abstracts-only feed is insufficient for PaperQA-style questions.  
2. Schema: `ResearchDocument` + `DocumentChunk` with version, permissions, extraction quality; optional `Item` join.  
3. Chat answer contract: **cite chunks**; support “not in corpus.”  
4. News RSS: feed discovery only; not KB evidence unless manually promoted.  
5. Deferred: WikiCrow/ContraCrow-scale contradiction product; multi-agent graphs; fine-tuning.  
6. Python: only if PDF extraction quality forces it; TypeScript owns API/retrieval initially.  
7. Measure later with `ai_qual_evals` / LitQA-like questions over the eval corpus (Week 3 plan).

## EXPERIMENT

**Day 2–4 proposal (small):**

1. Ingest PaperQA2 + Lost in the Middle + ALCE + RAGAS + Lewis RAG as full-text documents (arXiv HTML/PDF).  
2. Ask 10 body-dependent questions (e.g. LitQA2-style: “What ablation showed RCS helps?”) with abstract-only baseline vs chunk+cite baseline.  
3. Score: answer correctness, citation DOI/arXiv match, refusal quality.  
4. Success gate: chunk+cite beats abstract-only on attribution and body facts before building full chat UI.
