import { createChatCompletion, createOpenAIClient, getLlmConfig } from "@/lib/llm/openai";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";

export async function completeJson<T>(input: {
  stage: string;
  system: string;
  user: string;
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<T | null> {
  const config = getLlmConfig();
  if (!config) return null;
  const client = createOpenAIClient(config);
  const t0 = Date.now();
  try {
    const completion = await createChatCompletion(client, {
      model: config.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
    });
    const text = completion.choices[0]?.message?.content?.trim() ?? "";
    const usage = completion.usage;
    if (input.budget && usage?.total_tokens) {
      input.budget.tokensUsed += usage.total_tokens;
    }
    await input.tracer?.call({
      stage: input.stage,
      kind: "llm",
      provider: "openai",
      model: config.model,
      prompt: `${input.system}\n\n${input.user}`,
      response: text,
      latencyMs: Date.now() - t0,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
    });
    return JSON.parse(text) as T;
  } catch (err) {
    await input.tracer?.call({
      stage: input.stage,
      kind: "llm",
      provider: "openai",
      model: config.model,
      prompt: `${input.system}\n\n${input.user}`,
      latencyMs: Date.now() - t0,
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function completeText(input: {
  stage: string;
  system: string;
  user: string;
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<{ text: string; model: string } | null> {
  const config = getLlmConfig();
  if (!config) return null;
  const client = createOpenAIClient(config);
  const t0 = Date.now();
  try {
    const completion = await createChatCompletion(client, {
      model: config.model,
      temperature: 0.1,
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
    });
    const text =
      completion.choices[0]?.message?.content?.trim() ||
      "No answer generated from evidence.";
    const usage = completion.usage;
    if (input.budget && usage?.total_tokens) {
      input.budget.tokensUsed += usage.total_tokens;
    }
    await input.tracer?.call({
      stage: input.stage,
      kind: "llm",
      provider: "openai",
      model: config.model,
      prompt: `${input.system}\n\n${input.user}`,
      response: text,
      latencyMs: Date.now() - t0,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
    });
    return { text, model: config.model };
  } catch (err) {
    await input.tracer?.call({
      stage: input.stage,
      kind: "llm",
      provider: "openai",
      model: config.model,
      prompt: `${input.system}\n\n${input.user}`,
      latencyMs: Date.now() - t0,
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
