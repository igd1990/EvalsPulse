import { NextRequest, NextResponse } from "next/server";
import { runIngest } from "@/lib/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Manual refresh endpoint — same logic as `npm run ingest`. */
export async function POST(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("source") ?? undefined;
  try {
    const results = await runIngest(source || undefined);
    const failed = results.some((r) => r.error);
    return NextResponse.json(
      { ok: !failed, results },
      { status: failed ? 207 : 200 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
