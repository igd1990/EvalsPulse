import { NextRequest, NextResponse } from "next/server";
import { attachLabel, detachLabel } from "@/lib/labels";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { id: itemId } = await params;
  let body: { labelId?: string } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const labelId = body.labelId?.trim();
  if (!labelId) {
    return NextResponse.json({ error: "labelId is required" }, { status: 400 });
  }

  try {
    const result = await attachLabel(itemId, labelId);
    if (!result) {
      return NextResponse.json(
        { error: "Item or label not found" },
        { status: 404 },
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id: itemId } = await params;
  let labelId =
    req.nextUrl.searchParams.get("labelId")?.trim() ?? "";

  if (!labelId) {
    try {
      const body = await req.json();
      labelId = typeof body?.labelId === "string" ? body.labelId.trim() : "";
    } catch {
      // ignore — will 400 below
    }
  }

  if (!labelId) {
    return NextResponse.json({ error: "labelId is required" }, { status: 400 });
  }

  try {
    const ok = await detachLabel(itemId, labelId);
    if (!ok) {
      return NextResponse.json(
        { error: "Label not attached to this item" },
        { status: 404 },
      );
    }
    return NextResponse.json({ ok: true, itemId, labelId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
