import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { shouldStoreChatQueries } from "@/lib/chat/session";
import { loadTraceDetail } from "@/lib/research/tracer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sessionId = req.nextUrl.searchParams.get("sessionId");
    const traceId = req.nextUrl.searchParams.get("traceId");
    if (traceId) {
      const trace = await loadTraceDetail(traceId);
      if (!trace) {
        return NextResponse.json({ ok: false, error: "Unknown trace" }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        storeQueries: shouldStoreChatQueries(),
        trace: serializeTrace(trace, true),
      });
    }
    if (!sessionId) {
      return NextResponse.json(
        { ok: false, error: "sessionId or traceId required" },
        { status: 400 },
      );
    }
    const traces = await prisma.chatTrace.findMany({
      where: { sessionId },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        stages: { orderBy: { ordinal: "asc" } },
        calls: { orderBy: { createdAt: "asc" } },
      },
    });
    return NextResponse.json({
      ok: true,
      storeQueries: shouldStoreChatQueries(),
      traces: traces.map((trace) => serializeTrace(trace, false)),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

function serializeTrace(
  trace: {
    id: string;
    mode: string;
    status: string;
    pipeline: string;
    model: string | null;
    retrievalMode: string;
    retrieveMs: number;
    generateMs: number;
    question: string;
    retrievalQuery: string;
    rewrittenQuery: string | null;
    answer: string | null;
    evidenceJson: string;
    profileJson: string | null;
    criteriaJson: string | null;
    matrixJson: string | null;
    verificationJson: string | null;
    claimsJson: string | null;
    gapsJson: string | null;
    createdAt: Date;
    stages: Array<{
      ordinal: number;
      stage: string;
      moduleName: string;
      inputSummary: string;
      decision: string;
      outputJson: string;
      latencyMs: number;
      status: string;
    }>;
    calls: Array<{
      stage: string;
      kind: string;
      provider: string | null;
      model: string | null;
      prompt: string | null;
      response: string | null;
      latencyMs: number;
      promptTokens: number | null;
      completionTokens: number | null;
      status: string;
      error: string | null;
    }>;
  },
  detail: boolean,
) {
  return {
    id: trace.id,
    mode: trace.mode,
    status: trace.status,
    pipeline: trace.pipeline,
    model: trace.model,
    retrievalMode: trace.retrievalMode,
    retrieveMs: trace.retrieveMs,
    generateMs: trace.generateMs,
    question: trace.question,
    retrievalQuery: trace.retrievalQuery,
    rewrittenQuery: trace.rewrittenQuery,
    answer: trace.answer,
    evidence: JSON.parse(trace.evidenceJson),
    profile: trace.profileJson ? JSON.parse(trace.profileJson) : null,
    criteria: trace.criteriaJson ? JSON.parse(trace.criteriaJson) : null,
    matrix: trace.matrixJson ? JSON.parse(trace.matrixJson) : null,
    verification: trace.verificationJson ? JSON.parse(trace.verificationJson) : null,
    claims: trace.claimsJson ? JSON.parse(trace.claimsJson) : null,
    gaps: trace.gapsJson ? JSON.parse(trace.gapsJson) : null,
    createdAt: trace.createdAt.toISOString(),
    stages: detail
      ? trace.stages.map((stage) => ({
          ...stage,
          output: JSON.parse(stage.outputJson),
        }))
      : trace.stages.map((stage) => ({
          ordinal: stage.ordinal,
          stage: stage.stage,
          decision: stage.decision,
          latencyMs: stage.latencyMs,
          status: stage.status,
        })),
    calls: detail
      ? trace.calls
      : trace.calls.map((call) => ({
          stage: call.stage,
          kind: call.kind,
          model: call.model,
          latencyMs: call.latencyMs,
          status: call.status,
        })),
  };
}
