import {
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
  isFollowUpQuestion,
  loadHistory,
  rewriteFollowUp,
  shouldStoreChatQueries,
  type ChatTurn,
} from "@/lib/chat/session";

export type ChatCitation = {
  key: string;
  title: string;
  arxivId: string | null;
  url: string;
  sectionPath: string | null;
  chunkIndex: number;
  score: number;
  excerpt: string;
};

export type ChatClaim = {
  index: number;
  citationKeys: string[];
};

export type ChatAnswer = {
  answer: string;
  citations: ChatCitation[];
  claims: ChatClaim[];
  evidenceCount: number;
  mode: "grounded" | "insufficient_evidence" | "retrieval_only";
  model: string | null;
  sessionId: string;
  traceId: string | null;
  retrievalQuery: string;
  retrievalMode: RetrievalMode;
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

export function extractClaims(answer: string, citations: ChatCitation[]): ChatClaim[] {
  const found = new Map<number, Set<string>>();
  for (const match of answer.matchAll(/\[(\d+)\]/g)) {
    const index = Number(match[1]);
    const cite = citations[index - 1];
    if (!cite) continue;
    const set = found.get(index) ?? new Set<string>();
    set.add(cite.key);
    found.set(index, set);
  }
  return [...found.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, keys]) => ({ index, citationKeys: [...keys] }));
}

export function citationCheck(answer: string, citations: ChatCitation[]) {
  const used = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const missing = used.filter((n) => n < 1 || n > citations.length);
  const unused = citations
    .map((_, i) => i + 1)
    .filter((n) => !used.includes(n));
  return {
    ok: missing.length === 0,
    used,
    missing,
    unused,
  };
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
  } = {},
): Promise<ChatAnswer> {
  const q = question.trim();
  const persist = options.persist !== false;
  const sessionId = persist
    ? await ensureSession(options.sessionId)
    : options.sessionId || "ephemeral";
  const history = persist ? await loadHistory(sessionId) : [];
  const followUp = isFollowUpQuestion(q);
  const retrievalQuery = followUp ? rewriteFollowUp(q, history) : q;
  const retrievalMode = options.retrievalMode ?? "hybrid";

  const empty = async (
    answer: string,
    mode: ChatAnswer["mode"],
  ): Promise<ChatAnswer> => {
    const result: ChatAnswer = {
      answer,
      citations: [],
      claims: [],
      evidenceCount: 0,
      mode,
      model: null,
      sessionId,
      traceId: null,
      retrievalQuery,
      retrievalMode,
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
      citations,
      claims: extractClaims(answer, citations),
      evidenceCount: hits.length,
      mode: "retrieval_only",
      model: null,
      sessionId,
      traceId: null,
      retrievalQuery,
      retrievalMode,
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
  const completion = await client.chat.completions.create({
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

  const result: ChatAnswer = {
    answer,
    citations,
    claims: extractClaims(answer, citations),
    evidenceCount: hits.length,
    mode: "grounded",
    model: config.model,
    sessionId,
    traceId: null,
    retrievalQuery,
    retrievalMode,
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
