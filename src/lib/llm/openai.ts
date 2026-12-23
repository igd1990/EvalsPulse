import OpenAI from "openai";
import { ensureServerEnv } from "@/lib/env";

export type LlmConfig = {
  apiKey: string;
  model: string;
  provider: "openai";
};

/** Resolve OpenAI client config from env. Returns null when key is missing. */
export function getLlmConfig(): LlmConfig | null {
  ensureServerEnv();
  // Dynamic access avoids any static env inlining edge cases.
  const apiKey = String(process.env["OPENAI_API_KEY"] ?? "").trim();
  if (!apiKey) return null;

  const provider = (
    process.env["LLM_PROVIDER"]?.trim() || "openai"
  ).toLowerCase();
  if (provider !== "openai") {
    throw new Error(
      `Unsupported LLM_PROVIDER="${provider}". Only "openai" is supported.`,
    );
  }

  const model = process.env["OPENAI_MODEL"]?.trim() || "gpt-4o-mini";
  return { apiKey, model, provider: "openai" };
}

export function createOpenAIClient(config: LlmConfig = getLlmConfig()!): OpenAI {
  if (!config?.apiKey) {
    throw new Error("OPENAI_API_KEY is required");
  }
  return new OpenAI({ apiKey: config.apiKey });
}
