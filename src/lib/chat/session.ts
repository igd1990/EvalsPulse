import { prisma } from "@/lib/db/prisma";

export type ChatTurn = { role: "user" | "assistant"; content: string };

export async function ensureSession(sessionId?: string | null) {
  if (sessionId) {
    const existing = await prisma.chatSession.findUnique({
      where: { id: sessionId },
      select: { id: true },
    });
    if (existing) return existing.id;
  }
  const created = await prisma.chatSession.create({ data: {} });
  return created.id;
}

export async function loadHistory(sessionId: string, take = 8): Promise<ChatTurn[]> {
  const rows = await prisma.chatMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: "desc" },
    take,
    select: { role: true, content: true },
  });
  return rows
    .reverse()
    .map((row) => ({
      role: row.role === "assistant" ? "assistant" : "user",
      content: row.content,
    }));
}

export async function appendTurns(
  sessionId: string,
  turns: ChatTurn[],
): Promise<void> {
  if (turns.length === 0) return;
  await prisma.chatMessage.createMany({
    data: turns.map((turn) => ({
      sessionId,
      role: turn.role,
      content: turn.content.slice(0, 8000),
    })),
  });
  await prisma.chatSession.update({
    where: { id: sessionId },
    data: { updatedAt: new Date() },
  });
}

export type ContextKind =
  | "standalone"
  | "follow_up"
  | "refinement"
  | "comparison"
  | "new_topic"
  | "clarification_answer";

export type ContextCandidate = {
  role: ChatTurn["role"];
  content: string;
};

export type FollowUpResolution = {
  kind: ContextKind;
  originalQuery: string;
  contextDependency: boolean;
  candidates: ContextCandidate[];
  selectedContext: ContextCandidate[];
  rejectedContext: Array<ContextCandidate & { reason: string }>;
  rewrittenQuery: string;
};

const FOLLOW_UP_OPENING =
  /^(and|also|what about|how about|those|that one|this one|the same)\b/i;
const FOLLOW_UP_REFERENCE =
  /\b(those|that one|this one|the metrics|the formula|the paper|the previous)\b/i;
const REFINEMENT =
  /\b(specifically|narrow(?:er|ing)?|only|more precisely|in particular)\b/i;
const COMPARISON =
  /\b(compar(?:e|ed|ison)|versus|vs\.?|relative to|against the previous)\b/i;

function wordsOf(question: string): string[] {
  return question.trim().split(/\s+/).filter(Boolean);
}

function isCompleteQuestion(question: string): boolean {
  const words = wordsOf(question);
  if (words.length < 6) return false;
  return /^(what|why|how|when|which|who|where|is|are|does|do|can|could|should)\b/i.test(
    question.trim(),
  );
}

function refersToPriorSubject(question: string): boolean {
  return (
    /\b(it|they|them)\b/i.test(question) &&
    !/\b(G-Eval|LLM judges?|LLM evaluators?|embedding models?)\b/i.test(question)
  );
}

export function isFollowUpQuestion(question: string): boolean {
  const q = question.trim();
  if (!q) return false;
  if (FOLLOW_UP_OPENING.test(q)) return true;
  if (refersToPriorSubject(q)) return true;
  if (isCompleteQuestion(q)) return false;
  if (wordsOf(q).length <= 5) return true;
  return FOLLOW_UP_REFERENCE.test(q);
}

function classifyKind(question: string, history: ChatTurn[]): ContextKind {
  if (history.length === 0) return "standalone";
  const q = question.trim();
  if (COMPARISON.test(q) && (isFollowUpQuestion(q) || /\b(previous|earlier|above)\b/i.test(q))) {
    return "comparison";
  }
  if (REFINEMENT.test(q) && isFollowUpQuestion(q)) return "refinement";
  if (isFollowUpQuestion(q)) return "follow_up";
  if (isCompleteQuestion(q)) return "new_topic";
  return "standalone";
}

/** Decide whether prior turns belong in the retrieval query. */
export function resolveFollowUp(
  question: string,
  history: ChatTurn[],
  options?: { answeringClarification?: boolean },
): FollowUpResolution {
  const originalQuery = question.trim();
  const candidates = history.slice(-6).map((turn) => ({
    role: turn.role,
    content: turn.content,
  }));
  const lastUser = [...history].reverse().find((turn) => turn.role === "user");

  if (options?.answeringClarification && lastUser && !isCompleteQuestion(originalQuery)) {
    const selected = [{ role: lastUser.role, content: lastUser.content }];
    return {
      kind: "clarification_answer",
      originalQuery,
      contextDependency: true,
      candidates,
      selectedContext: selected,
      rejectedContext: candidates
        .filter((turn) => turn.content !== lastUser.content || turn.role !== lastUser.role)
        .map((turn) => ({
          ...turn,
          reason: "Only the question that prompted clarification is needed.",
        })),
      rewrittenQuery: `${lastUser.content} ${originalQuery}`,
    };
  }

  const kind = classifyKind(originalQuery, history);
  const depends = kind === "follow_up" || kind === "refinement" || kind === "comparison";
  if (!depends || !lastUser) {
    return {
      kind: history.length === 0 ? "standalone" : kind === "standalone" ? "standalone" : kind,
      originalQuery,
      contextDependency: false,
      candidates,
      selectedContext: [],
      rejectedContext: candidates.map((turn) => ({
        ...turn,
        reason: "The current question is complete and does not depend on prior turns.",
      })),
      rewrittenQuery: originalQuery,
    };
  }

  const selected = [{ role: lastUser.role, content: lastUser.content }];
  return {
    kind,
    originalQuery,
    contextDependency: true,
    candidates,
    selectedContext: selected,
    rejectedContext: candidates
      .filter((turn) => !(turn.role === "user" && turn.content === lastUser.content))
      .map((turn) => ({
        ...turn,
        reason: "A follow-up uses the previous user question only.",
      })),
    rewrittenQuery: `${lastUser.content} ${originalQuery}`,
  };
}

/** Expand short follow-ups using the previous user question. */
export function rewriteFollowUp(question: string, history: ChatTurn[]): string {
  return resolveFollowUp(question, history).rewrittenQuery;
}

export function shouldStoreChatQueries(): boolean {
  const flag = process.env.EVALSPULSE_STORE_CHAT_QUERIES?.trim().toLowerCase();
  if (flag === "true" || flag === "1") return true;
  if (flag === "false" || flag === "0") return false;
  return !(process.env.EVALSPULSE_BETA_CODE ?? "").trim();
}
