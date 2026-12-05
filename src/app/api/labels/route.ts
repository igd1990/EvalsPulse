import { NextRequest, NextResponse } from "next/server";
import { createLabel, listLabels } from "@/lib/labels";
import { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const labels = await listLabels();
    return NextResponse.json({ labels });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message, labels: [] }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: { name?: string; color?: string | null } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const label = await createLabel({
      name: body.name ?? "",
      color: body.color,
    });
    return NextResponse.json({ label }, { status: 201 });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "A label with that name already exists" },
        { status: 409 },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    const status =
      message.includes("required") ||
      message.includes("must be") ||
      message.includes("Color")
        ? 400
        : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
