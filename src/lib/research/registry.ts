import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import type { RubricQuestion } from "@/lib/research/types";

const REQUIRED_KEYS: Array<keyof RubricQuestion> = [
  "id",
  "version",
  "category",
  "question",
  "importance",
  "applicable_intents",
  "evidence_requirements",
  "applicability_conditions",
  "sources",
  "status",
];

let cached: RubricQuestion[] | null = null;

export function registryDir(): string {
  return join(process.cwd(), "registry");
}

export function validateRubric(raw: unknown, fileName: string): RubricQuestion {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${fileName}: registry entry must be an object`);
  }
  const row = raw as Record<string, unknown>;
  for (const key of REQUIRED_KEYS) {
    if (!(key in row)) throw new Error(`${fileName}: missing ${key}`);
  }
  const entry = row as unknown as RubricQuestion;
  if (!/^EQ\d{2}$/.test(entry.id)) {
    throw new Error(`${fileName}: invalid id ${entry.id}`);
  }
  if (!Array.isArray(entry.applicable_intents) || entry.applicable_intents.length === 0) {
    throw new Error(`${fileName}: applicable_intents required`);
  }
  if (!Array.isArray(entry.evidence_requirements) || entry.evidence_requirements.length === 0) {
    throw new Error(`${fileName}: evidence_requirements required`);
  }
  if (!Array.isArray(entry.sources)) {
    throw new Error(`${fileName}: sources must be an array`);
  }
  if (entry.status !== "active" && entry.status !== "draft") {
    throw new Error(`${fileName}: status must be active or draft`);
  }
  return entry;
}

export function loadRegistry(options?: { reload?: boolean }): RubricQuestion[] {
  if (cached && !options?.reload) return cached;
  const dir = registryDir();
  const files = readdirSync(dir)
    .filter((name) => /^EQ\d{2}\.json$/.test(name))
    .sort();
  if (files.length !== 20) {
    throw new Error(`Expected 20 registry files, found ${files.length} in ${dir}`);
  }
  const entries = files.map((file) => {
    const raw = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
    const entry = validateRubric(raw, file);
    if (`${entry.id}.json` !== file) {
      throw new Error(`${file}: id ${entry.id} does not match filename`);
    }
    return entry;
  });
  cached = entries;
  return entries;
}

export function getRubric(id: string): RubricQuestion {
  const found = loadRegistry().find((row) => row.id === id);
  if (!found) throw new Error(`Unknown rubric id ${id}`);
  return found;
}

export function registryVersion(): string {
  const versions = new Set(loadRegistry().map((row) => row.version));
  return [...versions].sort().join(",");
}
