import { prisma } from "@/lib/db/prisma";
import {
  normalizeLabelColor,
  normalizeLabelName,
  toLabelDTO,
  type LabelDTO,
} from "@/lib/label-utils";

export type { LabelDTO } from "@/lib/label-utils";
export { labelColorOrDefault, toLabelDTO } from "@/lib/label-utils";

export async function listLabels(): Promise<LabelDTO[]> {
  const rows = await prisma.label.findMany({
    orderBy: [{ name: "asc" }],
  });
  return rows.map(toLabelDTO);
}

export async function createLabel(input: {
  name: string;
  color?: string | null;
}): Promise<LabelDTO> {
  const name = normalizeLabelName(input.name);
  if (!name) throw new Error("Label name is required");
  if (name.length > 48) throw new Error("Label name must be 48 characters or fewer");

  const color = normalizeLabelColor(input.color);

  const row = await prisma.label.create({
    data: { name, color },
  });
  return toLabelDTO(row);
}

export async function deleteLabel(id: string): Promise<boolean> {
  const existing = await prisma.label.findUnique({ where: { id } });
  if (!existing) return false;
  await prisma.label.delete({ where: { id } });
  return true;
}

export async function attachLabel(
  itemId: string,
  labelId: string,
): Promise<{ itemId: string; label: LabelDTO } | null> {
  const [item, label] = await Promise.all([
    prisma.item.findUnique({ where: { id: itemId } }),
    prisma.label.findUnique({ where: { id: labelId } }),
  ]);
  if (!item || !label) return null;

  // User attach always wins as manual (upgrades a prior auto row).
  await prisma.itemLabel.upsert({
    where: { itemId_labelId: { itemId, labelId } },
    create: { itemId, labelId, origin: "manual" },
    update: { origin: "manual" },
  });

  return { itemId, label: toLabelDTO(label) };
}

export async function detachLabel(
  itemId: string,
  labelId: string,
): Promise<boolean> {
  const existing = await prisma.itemLabel.findUnique({
    where: { itemId_labelId: { itemId, labelId } },
  });
  if (!existing) return false;
  await prisma.itemLabel.delete({
    where: { itemId_labelId: { itemId, labelId } },
  });
  return true;
}
