import { config as loadDotenv } from "dotenv";
import { existsSync } from "fs";
import { resolve } from "path";

let loaded = false;

/**
 * Ensure `.env` / `.env.local` are applied for server code.
 * Next usually loads these, but on some Windows setups the key is visible to
 * `dotenv` while the Next process still sees an empty OPENAI_API_KEY (e.g. empty
 * inherited env shadowing, or server started before the key was set).
 */
export function ensureServerEnv(): void {
  if (loaded) return;
  loaded = true;

  const root = process.cwd();
  const files = [".env", ".env.local"];
  const key = () => (process.env.OPENAI_API_KEY ?? "").trim();

  for (const name of files) {
    const path = resolve(root, name);
    if (!existsSync(path)) continue;
    // First pass: fill missing keys only.
    loadDotenv({ path, override: false });
  }

  // If the key is still blank (empty string already in process.env blocks
  // non-override loads), force-read from .env files.
  if (!key()) {
    for (const name of files) {
      const path = resolve(root, name);
      if (!existsSync(path)) continue;
      loadDotenv({ path, override: true });
    }
  }
}

export function hasOpenAIKey(): boolean {
  ensureServerEnv();
  return Boolean((process.env.OPENAI_API_KEY ?? "").trim());
}
