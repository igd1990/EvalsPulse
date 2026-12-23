import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { shouldStoreChatQueries } from "@/lib/chat/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sessionId = req.nextUrl.searchParams.get("sessionId");
    if (!sessionId) {
      return NextResponse.json({ ok: false, error: "sessionId required" }, { status: 400 });
    }
    const traces = await prisma.chatTrace.findMany({
      where: { sessionId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return NextResponse.json({
      ok: true,
      storeQueries: shouldStoreChatQueries(),
      traces: traces.map((t) => ({
        id: t.id,
        mode: t.mode,
        model: t.model,
        retrievalMode: t.retrievalMode,
        retrieveMs: t.retrieveMs,
        generateMs: t.generateMs,
        question: t.question,
        retrievalQuery: t.retrievalQuery,
        evidence: JSON.parse(t.evidenceJson),
        createdAt: t.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
