import { loadEnvConfig } from "@next/env";
import { config as loadDotenv } from "dotenv";
import { existsSync, readFileSync } from "fs";
import { dirname, join, resolve } from "path";

export type EnvDebug = {
  cwd: string;
  projectRoot: string | null;
  envPath: string | null;
  envExists: boolean;
  keyLen: number;
};

let loaded = false;
let cachedDebug: EnvDebug | null = null;

function findProjectRoot(start: string): string | null {
  let dir = resolve(start);
  for (let i = 0; i < 8; i++) {
    const pkg = join(dir, "package.json");
    const env = join(dir, ".env");
    if (existsSync(pkg) && existsSync(env)) return dir;
    if (existsSync(pkg)) {
      // Prefer a root that has package.json even if .env is missing yet
      if (existsSync(env)) return dir;
      // Keep walking, but remember this candidate if nothing better
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Fallback: nearest package.json
  dir = resolve(start);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  let raw = readFileSync(path, "utf8");
  // Strip UTF-8 BOM (common on Windows Notepad saves)
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function keyLen(): number {
  return (process.env.OPENAI_API_KEY ?? "").trim().length;
}

/**
 * Ensure `.env` is applied for server code. Walks up from cwd to find the
 * project root (package.json + .env) — important when Next's cwd differs.
 */
export function ensureServerEnv(): EnvDebug {
  if (loaded && cachedDebug) {
    cachedDebug.keyLen = keyLen();
    return cachedDebug;
  }

  const cwd = process.cwd();
  const projectRoot = findProjectRoot(cwd) ?? cwd;
  const envPath = join(projectRoot, ".env");
  const envLocalPath = join(projectRoot, ".env.local");

  // 1) Next's own loader
  loadEnvConfig(projectRoot);

  // 2) dotenv fill-missing, then override if still empty
  for (const path of [envPath, envLocalPath]) {
    if (!existsSync(path)) continue;
    loadDotenv({ path, override: false });
  }
  if (!keyLen()) {
    for (const path of [envPath, envLocalPath]) {
      if (!existsSync(path)) continue;
      loadDotenv({ path, override: true });
    }
  }

  // 3) Manual parse fallback (handles BOM / odd Windows encodings dotenv misses)
  if (!keyLen() && existsSync(envPath)) {
    try {
      const parsed = parseEnvFile(envPath);
      for (const [k, v] of Object.entries(parsed)) {
        if (!(process.env[k] ?? "").trim() && v.trim()) {
          process.env[k] = v;
        }
      }
      // Force OPENAI key from file if still blank
      if (!keyLen() && parsed.OPENAI_API_KEY?.trim()) {
        process.env.OPENAI_API_KEY = parsed.OPENAI_API_KEY.trim();
      }
    } catch {
      // ignore parse errors; debug will show keyLen 0
    }
  }

  loaded = true;
  cachedDebug = {
    cwd,
    projectRoot,
    envPath: existsSync(envPath) ? envPath : null,
    envExists: existsSync(envPath),
    keyLen: keyLen(),
  };
  return cachedDebug;
}

export function hasOpenAIKey(): boolean {
  return ensureServerEnv().keyLen > 0;
}

export function getEnvDebug(): EnvDebug {
  return ensureServerEnv();
}
