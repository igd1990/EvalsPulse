import { after, NextRequest, NextResponse } from "next/server";
import { flushPaperCache } from "@/lib/kb/paper-cache";
import { answerWithKb } from "@/lib/kb/chat";
import { retrieveEvidence, type RetrievalMode } from "@/lib/kb/retrieve";
import type { PipelineId } from "@/lib/research/types";
import { getEnvDebug, hasOpenAIKey } from "@/lib/env";
import {
  betaCodeMatches,
  betaCodeRequired,
  clientKey,
  rateLimit,
} from "@/lib/chat/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function readBeta(req: NextRequest, bodyCode?: string): boolean {
  if (!betaCodeRequired()) return true;
  const header = req.headers.get("x-evalspulse-beta");
  const cookie = req.cookies.get("evalspulse_beta")?.value;
  return betaCodeMatches(bodyCode || header || cookie);
}

/** Grounded chat over the research KB. Retrieval always runs before generation. */
export async function POST(req: NextRequest) {
  try {
    if (!rateLimit(`chat:${clientKey(req)}`)) {
      return NextResponse.json(
        { ok: false, error: "Rate limit exceeded. Try again in a minute." },
        { status: 429 },
      );
    }

    const body = (await req.json()) as {
      question?: string;
      retrieveOnly?: boolean;
      limit?: number;
      sessionId?: string;
      betaCode?: string;
      retrievalMode?: RetrievalMode;
      pipeline?: PipelineId | "research" | "baseline_rag";
      filters?: {
        fullTextOnly?: boolean;
        arxivIds?: string[];
        yearFrom?: number;
        yearTo?: number;
      };
    };

    if (!readBeta(req, body.betaCode)) {
      return NextResponse.json(
        { ok: false, error: "Invite code required for this private beta." },
        { status: 401 },
      );
    }

    const question = (body.question ?? "").trim();
    if (!question) {
      return NextResponse.json(
        { ok: false, error: "question is required" },
        { status: 400 },
      );
    }

    if (body.retrieveOnly) {
      const evidence = await retrieveEvidence(question, {
        limit: body.limit ?? 6,
        mode: body.retrievalMode ?? "hybrid",
        filters: body.filters,
      });
      return NextResponse.json({
        ok: true,
        mode: "retrieve_only",
        evidence,
      });
    }

    const result = await answerWithKb(question, {
      limit: body.limit ?? 8,
      sessionId: body.sessionId,
      filters: body.filters,
      retrievalMode: body.retrievalMode ?? "hybrid",
      pipeline: body.pipeline ?? "F",
      deferCacheWrite: true,
    });
    after(() => flushPaperCache());
    const envDebug = getEnvDebug();
    const res = NextResponse.json({
      ok: true,
      hasOpenAIKey: hasOpenAIKey(),
      envDebug,
      ...result,
    });
    if (body.betaCode && betaCodeMatches(body.betaCode)) {
      res.cookies.set("evalspulse_beta", body.betaCode, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
    }
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
