import { NextRequest, NextResponse } from "next/server";
import { runIngestAndLabel } from "@/lib/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Manual refresh endpoint — same logic as `npm run ingest` (includes auto-label). */
export async function POST(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("source") ?? undefined;
  try {
    const { ingest, autoLabel } = await runIngestAndLabel(
      source || undefined,
    );
    const failed =
      ingest.some((r) => r.error) || Boolean(autoLabel && autoLabel.errors > 0);
    return NextResponse.json(
      { ok: !failed, results: ingest, autoLabel: autoLabel ?? null },
      { status: failed ? 207 : 200 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
