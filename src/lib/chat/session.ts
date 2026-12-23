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

export function isFollowUpQuestion(question: string): boolean {
  const q = question.trim();
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length <= 5) return true;
  return /^(and|also|what about|how about|those|that|this|it)\b/i.test(q)
    || /\b(those|that|this one|the metrics|the formula|the paper)\b/i.test(q);
}

/** Expand short follow-ups using the previous user question. */
export function rewriteFollowUp(question: string, history: ChatTurn[]): string {
  const q = question.trim();
  const lastUser = [...history].reverse().find((t) => t.role === "user");
  if (!lastUser) return q;
  if (!isFollowUpQuestion(q)) return q;
  return `${lastUser.content} ${q}`;
}

export function shouldStoreChatQueries(): boolean {
  const flag = process.env.EVALSPULSE_STORE_CHAT_QUERIES?.trim().toLowerCase();
  if (flag === "true" || flag === "1") return true;
  if (flag === "false" || flag === "0") return false;
  return !(process.env.EVALSPULSE_BETA_CODE ?? "").trim();
}
