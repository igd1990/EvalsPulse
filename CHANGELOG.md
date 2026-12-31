# Changelog

Each pull request adds its own entry here, on its own branch, so the entry lands with the change. Newest merge first; dates are merge dates in US Eastern time.

## v1.0.0

- v1.0.0 freezes the current implementation.
- Records the MIT copyright notice: Copyright (c) 2026 Indraroop Ghosh Dastidar.
- Model-written chat answers have not been tested with an OpenAI key.

## [#15](https://github.com/igd1990/EvalsPulse/pull/15) Search for the main question before related rubrics (2026-12-30)

- Chat now searches for the question itself and the effect it names first. Searches for supporting rubrics wait until a relevant finding turns up. Metric choice (EQ02) is no longer required for questions about one effect on a judge, such as prompt formatting, unless they ask about metrics.
- Answers give the main finding even when another rubric is still open, and list that rubric on a separate line.
- `logs/chat-traces.log` shows the time and tokens each stage used. Added `npm run check:central-question`. The answers and model times have not been tested with an OpenAI key.

## [#14](https://github.com/igd1990/EvalsPulse/pull/14) Use a paper's findings and tables in chat answers (2026-12-30)

- Chat now picks a fetched paper's passages by what the question asks about, including whole results tables and the limitations, instead of the start of its first sections. The evidence check, the answer, and the verifier read the same passages, and the answer says when a study changed more than the question asks about.
- Claims the verifier rejects are now removed by name. Before, they became "[object Object]", which could keep the rejected claim and delete a valid one. Asking the same question again also fetches the full paper again instead of reusing only its abstract.
- Added `npm run check:paper-evidence` and more detail in `logs/chat-traces.log`. The answers have not been tested with an OpenAI key.

## [#13](https://github.com/igd1990/EvalsPulse/pull/13) Stop mixing the previous question into self-contained ones (2026-12-30)

- A question that names its own subject and then says "it", "they", or "them" is now searched on its own. #12 had added the previous question to most of these.
- "Is it better to…" and similar wording no longer counts as a follow-up. "How consistent is it?" still does.
- Added both kinds of question to `npm run check:context`.

## [#12](https://github.com/igd1990/EvalsPulse/pull/12) Break research questions into parts before searching (2026-12-30)

- Chat now works out what a question studies, the effect it asks about, and what to exclude, then uses that for search text, paper ranking, and rubric choice. Phrases such as "in order to" and long-context "position" no longer count as reliability or answer-order questions, and follow-ups that say "it" keep the previous question.
- Fixed chat without an OpenAI key: it no longer drops sentences from the source excerpts or labels the reply "qualified". Model-written answers are unchanged.
- Added `npm run check:decomposition` and `npm run check:context`; the answer check in the first has not been run with an OpenAI key. `npm run check:p0` passes again, partly because one expectation from #11 was dropped: "When should I refuse to trust an LLM judge…" is still classified as a reliability question.

## [#11](https://github.com/igd1990/EvalsPulse/pull/11) Add regression cases for over-broad reliability questions (2026-12-30)

- Tests only, no change to chat. Added P0 cases for questions wrongly treated as being about evaluator reliability because they contain words such as "order", "position", or "trust".
- Added checks that real reliability questions are still recognized.
- `npm run check:p0` fails on three of these cases until #12 lands.

## [#10](https://github.com/igd1990/EvalsPulse/pull/10) Add a chat answer summary and a wider layout (2026-12-30)

- `/chat` shows a short model-written summary above the detailed answer.
- No summary appears when there is no OpenAI key, no evidence was found, chat asks for clarification, or the summary call fails.
- The chat page is wider, up to 1120px. The feed page keeps its width.

## [#9](https://github.com/igd1990/EvalsPulse/pull/9) Link chat citation markers to the cited papers (2026-12-30)

- Markers such as `[6]` in a `/chat` answer are now links to the cited paper. Hovering one shows the paper title and arXiv id.
- The Citations list shows the same numbers as the markers.
- Added this changelog, with entries for #1 to #8 written afterwards from their descriptions and diffs.

## [#7](https://github.com/igd1990/EvalsPulse/pull/7) Fix arXiv full-text extraction (2026-12-28)

- Paper text now comes from arxiv.org HTML instead of ar5iv, with the PDF as a fallback. Abstract and catalogue pages are rejected.
- Text must contain real paper sections before it is used, cached, or added to the knowledge base. Older cached or seeded papers with bad text are reindexed.
- Added `npm run check:arxiv-extraction`.

## [#6](https://github.com/igd1990/EvalsPulse/pull/6) Trace research decisions and stop unsupported claims (2026-12-28)

- Complete questions are no longer mixed with earlier chat turns; short follow-ups still use the previous question.
- Claims that fail verification are removed from the qualified answer.
- The trace log records more of each decision, and a new `/metrics` page and `npm run metrics:research` report rates computed from stored traces.

## [#5](https://github.com/igd1990/EvalsPulse/pull/5) Fix rubric, clarification, retrieval, and verification decisions (2026-12-28)

- Rubric status and its explanation come from the same rule, and broad questions no longer pull in unrelated rubrics.
- Underspecified domain questions ask for clarification before searching, and retrieval stops once new evidence stops helping.
- If an answer still fails verification after revision, the reply keeps only its cited claims and lists the open gaps. Added `npm run check:p0`.

## [#8](https://github.com/igd1990/EvalsPulse/pull/8) Add adaptive arXiv retrieval and readable chat traces (2026-12-28)

- When the local knowledge base leaves required evidence gaps, chat checks a paper cache and then searches arXiv live.
- Chat traces are written to a readable log file, `logs/chat-traces.log`, instead of being shown on the chat page.
- The dev server accepts local-network addresses, so `/chat` works from other than localhost. Merged before #5, despite its higher number.

## [#4](https://github.com/igd1990/EvalsPulse/pull/4) Upgrade `/chat` to the rubric-guided research pipeline (2026-12-28)

- `/chat` now analyzes the question, picks evaluation rubrics, gathers evidence for each one, searches for gaps, and verifies the answer.
- Added the 20-question rubric registry (EQ01 to EQ20), a 50-query benchmark, stored per-query traces, and structured researcher feedback.

## [#3](https://github.com/igd1990/EvalsPulse/pull/3) Bring EvalsPulse Chat into `main` (2026-12-22)

- Merged the `feature/evals-chat` branch into `main`, including everything in #2.
- Also added the chat planning documents: the day 1 audit, plan notes, document schema draft, and seed paper list.

## [#2](https://github.com/igd1990/EvalsPulse/pull/2) EvalsPulse Chat MVP (2026-12-22)

- Added `/chat`: answers with citations from a knowledge base of seeded evaluation papers, with follow-up questions, feedback, and refusal of off-topic questions.
- Added hybrid retrieval, retrieval benchmarks, and an optional private-beta access code with rate limits.
- Merged into `feature/evals-chat`, not `main`; it reached `main` through #3.

## [#1](https://github.com/igd1990/EvalsPulse/pull/1) EvalsPulse MVP feed (2026-12-04)

- First version of the app: a chronological feed of AI evaluation updates from arXiv and Google News, with search, filters, and seen/unseen state.
- Added manual labels, plus automatic labels and short summaries when an OpenAI key is set, and weekly highlights.
