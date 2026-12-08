import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const name of [".env", ".env.local"]) {
  const path = join(root, name);
  if (existsSync(path)) loadEnv({ path, override: false });
}
if (!(process.env.OPENAI_API_KEY ?? "").trim()) {
  for (const name of [".env", ".env.local"]) {
    const path = join(root, name);
    if (existsSync(path)) loadEnv({ path, override: true });
  }
}

const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [nextBin, ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 0));
