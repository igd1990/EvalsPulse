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

function isUnsupportedTemperatureError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    /temperature/i.test(message) &&
    /(unsupported|does not support|only the default)/i.test(message)
  );
}

/** Call chat completions, retrying without temperature when the model rejects it. */
export async function createChatCompletion(
  client: OpenAI,
  body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
) {
  try {
    return await client.chat.completions.create(body);
  } catch (err) {
    if (body.temperature === undefined || !isUnsupportedTemperatureError(err)) {
      throw err;
    }
    const retry = { ...body };
    delete retry.temperature;
    return await client.chat.completions.create(retry);
  }
}

export async function createChatCompletionProfiled(
  client: OpenAI,
  body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
): Promise<{ completion: OpenAI.Chat.ChatCompletion; retryCount: number }> {
  try {
    return { completion: await client.chat.completions.create(body), retryCount: 0 };
  } catch (err) {
    if (body.temperature === undefined || !isUnsupportedTemperatureError(err)) {
      throw err;
    }
    const retry = { ...body };
    delete retry.temperature;
    return { completion: await client.chat.completions.create(retry), retryCount: 1 };
  }
}
