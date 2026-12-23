/**
 * Windows-safe Next launcher: load .env first, then spawn Next.
 * Avoids `node -r dotenv/config`, which can break under Git Bash / NODE_OPTIONS.
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const name of [".env", ".env.local"]) {
  const path = join(root, name);
  if (existsSync(path)) {
    loadEnv({ path, override: false });
  }
}
// If key still empty (empty inherited env), override from .env
if (!(process.env.OPENAI_API_KEY ?? "").trim()) {
  for (const name of [".env", ".env.local"]) {
    const path = join(root, name);
    if (existsSync(path)) loadEnv({ path, override: true });
  }
}

const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Usage: node scripts/run-next.mjs <next-args...>");
  process.exit(1);
}

const child = spawn(process.execPath, [nextBin, ...args], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
