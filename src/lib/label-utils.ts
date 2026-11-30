export type LabelDTO = {
  id: string;
  name: string;
  color: string | null;
  createdAt: string;
};

const DEFAULT_COLOR = "#0f7a5a";

export function normalizeLabelName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function normalizeLabelColor(
  color: string | null | undefined,
): string | null {
  if (color == null || color.trim() === "") return null;
  const raw = color.trim();
  const hex = raw.startsWith("#") ? raw : `#${raw}`;
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) {
    throw new Error("Color must be a 6-digit hex value (e.g. #0f7a5a)");
  }
  return hex.toLowerCase();
}

export function labelColorOrDefault(color: string | null | undefined): string {
  return color && /^#[0-9A-Fa-f]{6}$/i.test(color) ? color : DEFAULT_COLOR;
}

export function toLabelDTO(row: {
  id: string;
  name: string;
  color: string | null;
  createdAt: Date;
}): LabelDTO {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: row.createdAt.toISOString(),
  };
}
