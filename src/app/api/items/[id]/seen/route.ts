import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  let body: { seen?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const seen = body.seen !== false;

  const item = await prisma.item.findUnique({ where: { id } });
  if (!item) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const state = await prisma.itemState.upsert({
    where: { itemId: id },
    create: { itemId: id, seenAt: seen ? new Date() : null },
    update: { seenAt: seen ? new Date() : null },
  });

  return NextResponse.json({
    id,
    seen: Boolean(state.seenAt),
    seenAt: state.seenAt?.toISOString() ?? null,
  });
}
