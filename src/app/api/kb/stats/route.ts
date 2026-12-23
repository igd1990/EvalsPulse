import { NextResponse } from "next/server";
import { kbStats } from "@/lib/kb/ingest";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const stats = await kbStats();
    const docs = await prisma.researchDocument.findMany({
      select: {
        id: true,
        arxivId: true,
        title: true,
        year: true,
        contentLevel: true,
        ingestStatus: true,
        _count: { select: { chunks: true } },
      },
      orderBy: { year: "desc" },
      take: 50,
    });
    return NextResponse.json({
      ok: true,
      documentCount: stats.documents,
      chunkCount: stats.chunks,
      embeddedCount: stats.embedded,
      documents: docs.map((d) => ({
        id: d.id,
        arxivId: d.arxivId,
        title: d.title,
        year: d.year,
        contentLevel: d.contentLevel,
        ingestStatus: d.ingestStatus,
        chunks: d._count.chunks,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
