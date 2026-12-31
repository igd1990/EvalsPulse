import {
  createChatCompletion,
  createOpenAIClient,
  getLlmConfig,
} from "@/lib/llm/openai";
import {
  retrieveEvidence,
  type EvidenceHit,
  type RetrievalMode,
  type RetrieveFilters,
} from "@/lib/kb/retrieve";
import { isEvalDomainQuestion } from "@/lib/kb/domain";
import { prisma } from "@/lib/db/prisma";
import {
  appendTurns,
  ensureSession,
  loadHistory,
  resolveFollowUp,
  shouldStoreChatQueries,
  type ChatTurn,
} from "@/lib/chat/session";
import { answerResearchQuery } from "@/lib/research/pipeline";
import { generateAnswerSummary } from "@/lib/research/answer-summary";
import type { PipelineId } from "@/lib/research/types";

export type { ChatCitation, ChatClaim } from "@/lib/kb/citations";
import {
  extractClaims,
  citationCheck,
  type ChatCitation,
  type ChatClaim,
} from "@/lib/kb/citations";
export { extractClaims, citationCheck };

export type ChatAnswer = {
  answer: string;
  /** Short LLM summary of the answer; empty when skipped or unavailable. */
  summary: string;
  citations: ChatCitation[];
  claims: ChatClaim[];
  evidenceCount: number;
  mode: "grounded" | "insufficient_evidence" | "retrieval_only" | "needs_clarification" | "qualified";
  model: string | null;
  sessionId: string;
  traceId: string | null;
  retrievalQuery: string;
  retrievalMode: RetrievalMode;
  pipeline?: string;
  profile?: unknown;
  selectedCriteria?: unknown;
  evidenceMatrix?: unknown;
  verification?: unknown;
  gaps?: string[];
  /** The entries of `gaps` that do not concern the main finding. */
  secondaryGaps?: string[];
  retrieveMs?: number;
  generateMs?: number;
  adaptiveRetrieval?: unknown;
};

function toCitations(hits: EvidenceHit[]): ChatCitation[] {
  return hits.map((h) => ({
    key: h.citationKey,
    title: h.title,
    arxivId: h.arxivId,
    url: h.primaryUrl,
    sectionPath: h.sectionPath,
    chunkIndex: h.chunkIndex,
    score: h.score,
    excerpt: h.text.slice(0, 320) + (h.text.length > 320 ? "…" : ""),
  }));
}

function formatEvidenceBlock(hits: EvidenceHit[]): string {
  return hits
    .map(
      (h, i) =>
        `[${i + 1}] (${h.citationKey}) ${h.title}\n${h.text.slice(0, 2200)}`,
    )
    .join("\n\n");
}

async function persistTrace(input: {
  sessionId: string;
  question: string;
  retrievalQuery: string;
  mode: string;
  model: string | null;
  retrievalMode: string;
  retrieveMs: number;
  generateMs: number;
  hits: EvidenceHit[];
}): Promise<string> {
  const store = shouldStoreChatQueries();
  const trace = await prisma.chatTrace.create({
    data: {
      sessionId: input.sessionId,
      question: store ? input.question : "[redacted]",
      retrievalQuery: store ? input.retrievalQuery : "[redacted]",
      mode: input.mode,
      model: input.model,
      retrievalMode: input.retrievalMode,
      retrieveMs: input.retrieveMs,
      generateMs: input.generateMs,
      evidenceJson: JSON.stringify(
        input.hits.map((h) => ({
          key: h.citationKey,
          arxivId: h.arxivId,
          score: h.score,
        })),
      ),
    },
  });
  return trace.id;
}

export async function answerWithKb(
  question: string,
  options: {
    limit?: number;
    sessionId?: string | null;
    filters?: RetrieveFilters;
    retrievalMode?: RetrievalMode;
    persist?: boolean;
    pipeline?: PipelineId | "research" | "baseline_rag";
    liveArxiv?: boolean;
    deferCacheWrite?: boolean;
  } = {},
): Promise<ChatAnswer> {
  const pipeline = options.pipeline ?? "F";
  if (pipeline !== "B" && pipeline !== "baseline_rag") {
    return answerResearchQuery(question, {
      sessionId: options.sessionId,
      filters: options.filters,
      retrievalMode: options.retrievalMode,
      persist: options.persist,
      pipeline: pipeline === "research" ? "F" : (pipeline as PipelineId),
      liveArxiv: options.liveArxiv,
      deferCacheWrite: options.deferCacheWrite,
    });
  }
  const q = question.trim();
  const persist = options.persist !== false;
  const sessionId = persist
    ? await ensureSession(options.sessionId)
    : options.sessionId || "ephemeral";
  const history = persist ? await loadHistory(sessionId) : [];
  const resolution = resolveFollowUp(q, history);
  const followUp = resolution.contextDependency;
  const retrievalQuery = resolution.rewrittenQuery;
  const retrievalMode = options.retrievalMode ?? "hybrid";

  const empty = async (
    answer: string,
    mode: ChatAnswer["mode"],
  ): Promise<ChatAnswer> => {
    const result: ChatAnswer = {
      answer,
      summary: "",
      citations: [],
      claims: [],
      evidenceCount: 0,
      mode,
      model: null,
      sessionId,
      traceId: null,
      retrievalQuery,
      retrievalMode,
      pipeline: "B",
    };
    if (persist) {
      result.traceId = await persistTrace({
        sessionId,
        question: q,
        retrievalQuery,
        mode,
        model: null,
        retrievalMode,
        retrieveMs: 0,
        generateMs: 0,
        hits: [],
      });
      await appendTurns(sessionId, [
        { role: "user", content: q },
        { role: "assistant", content: answer },
      ]);
    }
    return result;
  };

  if (!q) {
    return empty(
      "Ask a question about AI evaluation research in the seed corpus.",
      "insufficient_evidence",
    );
  }

  if (!isEvalDomainQuestion(followUp ? retrievalQuery : q)) {
    return empty(
      "This corpus is AI evaluation papers (benchmarks, RAG evaluation, judges, code evals). That question is outside the knowledge base. Try a benchmark, metric, or named paper such as Ragas or PaperQA2.",
      "insufficient_evidence",
    );
  }

  const t0 = Date.now();
  const hits = await retrieveEvidence(retrievalQuery, {
    limit: options.limit ?? 8,
    mode: retrievalMode,
    filters: options.filters,
  });
  const retrieveMs = Date.now() - t0;
  const citations = toCitations(hits);

  if (hits.length === 0) {
    const result = await empty(
      "Insufficient evidence in the EvalsPulse knowledge base for this question. Try a more specific eval/benchmark topic, or seed the corpus (`npm run kb:seed`).",
      "insufficient_evidence",
    );
    return result;
  }

  const config = getLlmConfig();
  if (!config) {
    const bullets = hits
      .slice(0, 4)
      .map((h, i) => `[${i + 1}] ${h.title}: ${h.text.slice(0, 220)}…`)
      .join("\n");
    const answer = `Retrieved evidence (server does not see OPENAI_API_KEY — showing sources only).\n\n${bullets}`;
    const result: ChatAnswer = {
      answer,
      summary: "",
      citations,
      claims: extractClaims(answer, citations),
      evidenceCount: hits.length,
      mode: "retrieval_only",
      model: null,
      sessionId,
      traceId: null,
      retrievalQuery,
      retrievalMode,
      pipeline: "B",
    };
    if (persist) {
      result.traceId = await persistTrace({
        sessionId,
        question: q,
        retrievalQuery,
        mode: result.mode,
        model: null,
        retrievalMode,
        retrieveMs,
        generateMs: 0,
        hits,
      });
      await appendTurns(sessionId, [
        { role: "user", content: q },
        { role: "assistant", content: answer },
      ]);
    }
    return result;
  }

  const client = createOpenAIClient(config);
  const evidence = formatEvidenceBlock(hits);
  const historyMessages = history.slice(-6).map((turn: ChatTurn) => ({
    role: turn.role,
    content: turn.content,
  }));
  const t1 = Date.now();
  const completion = await createChatCompletion(client, {
    model: config.model,
    temperature: 0.1,
    messages: [
      {
        role: "system",
        content: [
          "You are EvalsPulse Chat for AI evaluation research.",
          "Use ONLY the provided evidence snippets.",
          "If the question names a paper (e.g. Ragas) and evidence from that paper is present, prefer those snippets and answer from them.",
          "When evidence contains the requested facts (metrics, formulas, definitions), answer fully with [n] citations.",
          "Each factual claim should cite the supporting snippet as [n].",
          "Only say you lack sufficient evidence if NONE of the snippets address the question.",
          "Do not invent metrics or formulas that are not in the evidence.",
          "Be concise and technical.",
        ].join(" "),
      },
      ...historyMessages,
      {
        role: "user",
        content: `Question: ${q}\n\nEvidence:\n${evidence}\n\nWrite a grounded answer with [n] citations.`,
      },
    ],
  });
  const generateMs = Date.now() - t1;

  const answer =
    completion.choices[0]?.message?.content?.trim() ||
    "No answer generated from evidence.";

  const summary = await generateAnswerSummary({
    question: retrievalQuery,
    answer,
    matrix: { rows: [] },
    hits,
  });

  const result: ChatAnswer = {
    answer,
    summary,
    citations,
    claims: extractClaims(answer, citations),
    evidenceCount: hits.length,
    mode: "grounded",
    model: config.model,
    sessionId,
    traceId: null,
    retrievalQuery,
    retrievalMode,
    pipeline: "B",
  };
  if (persist) {
    result.traceId = await persistTrace({
      sessionId,
      question: q,
      retrievalQuery,
      mode: result.mode,
      model: config.model,
      retrievalMode,
      retrieveMs,
      generateMs,
      hits,
    });
    await appendTurns(sessionId, [
      { role: "user", content: q },
      { role: "assistant", content: answer },
    ]);
  }
  return result;
}
