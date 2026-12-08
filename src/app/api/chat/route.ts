import { NextRequest, NextResponse } from "next/server";
import { answerWithKb } from "@/lib/kb/chat";
import { retrieveEvidence } from "@/lib/kb/retrieve";
import { getEnvDebug, hasOpenAIKey } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Grounded chat over the research KB. Retrieval always runs before generation. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      question?: string;
      retrieveOnly?: boolean;
      limit?: number;
    };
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
      });
      return NextResponse.json({
        ok: true,
        mode: "retrieve_only",
        evidence,
      });
    }

    const result = await answerWithKb(question, { limit: body.limit ?? 6 });
    const envDebug = getEnvDebug();
    return NextResponse.json({
      ok: true,
      hasOpenAIKey: hasOpenAIKey(),
      envDebug, // safe: cwd / paths / keyLen only — never the secret
      ...result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
