import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { betaCodeMatches, betaCodeRequired, clientKey, rateLimit } from "@/lib/chat/gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    if (!rateLimit(`feedback:${clientKey(req)}`, 20)) {
      return NextResponse.json({ ok: false, error: "Rate limit exceeded." }, { status: 429 });
    }
    const body = (await req.json()) as {
      sessionId?: string;
      traceId?: string;
      helpful?: boolean;
      comment?: string;
      missedConsideration?: string;
      irrelevantMetric?: string;
      evidenceSupport?: string;
      usableForDesign?: boolean;
      wouldAnswerDifferently?: string;
    };
    if (betaCodeRequired()) {
      const cookie = req.cookies.get("evalspulse_beta")?.value;
      if (!betaCodeMatches(cookie)) {
        return NextResponse.json({ ok: false, error: "Invite code required." }, { status: 401 });
      }
    }
    if (!body.sessionId || typeof body.helpful !== "boolean") {
      return NextResponse.json(
        { ok: false, error: "sessionId and helpful are required" },
        { status: 400 },
      );
    }
    const session = await prisma.chatSession.findUnique({
      where: { id: body.sessionId },
      select: { id: true },
    });
    if (!session) {
      return NextResponse.json({ ok: false, error: "Unknown session" }, { status: 404 });
    }
    const row = await prisma.chatFeedback.create({
      data: {
        sessionId: body.sessionId,
        traceId: body.traceId ?? null,
        helpful: body.helpful,
        comment: body.comment?.slice(0, 500) || null,
        missedConsideration: body.missedConsideration?.slice(0, 1000) || null,
        irrelevantMetric: body.irrelevantMetric?.slice(0, 1000) || null,
        evidenceSupport: body.evidenceSupport?.slice(0, 1000) || null,
        usableForDesign:
          typeof body.usableForDesign === "boolean" ? body.usableForDesign : null,
        wouldAnswerDifferently: body.wouldAnswerDifferently?.slice(0, 1000) || null,
      },
    });
    return NextResponse.json({ ok: true, id: row.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
