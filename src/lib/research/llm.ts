import {
  createChatCompletionProfiled,
  createOpenAIClient,
  getLlmConfig,
} from "@/lib/llm/openai";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";
import { getResearchBudgets } from "@/lib/research/budgets";

export type LlmContextManifest = {
  evidenceIds: string[];
  excerptChars: number[];
  truncated: boolean;
};

const PROMPT_VERSION = "research-v2";

function estimateCost(promptTokens: number | null, completionTokens: number | null): number | null {
  if (promptTokens == null && completionTokens == null) return null;
  return ((promptTokens ?? 0) * 0.15 + (completionTokens ?? 0) * 0.6) / 1_000_000;
}

async function recordContext(
  tracer: QueryTracer | undefined,
  stage: string,
  context: LlmContextManifest | undefined,
  budget: BudgetState | undefined,
) {
  if (!tracer || !context) return;
  const budgets = getResearchBudgets();
  await tracer.stage({
    stage: "llm_context",
    moduleName: "llm",
    inputSummary: stage,
    decision: `${context.evidenceIds.length} evidence passages`,
    output: {
      stage,
      evidenceIds: context.evidenceIds,
      excerptChars: context.excerptChars,
      truncated: context.truncated,
      promptVersion: PROMPT_VERSION,
      remainingTokens: budget ? Math.max(0, budgets.tokenBudget - budget.tokensUsed) : null,
      remainingMs: budget ? Math.max(0, budgets.latencyBudgetMs - (Date.now() - budget.startedAt)) : null,
      timeToFirstTokenMs: null,
    },
    latencyMs: 0,
  });
}

export async function completeJson<T>(input: {
  stage: string;
  system: string;
  user: string;
  tracer?: QueryTracer;
  budget?: BudgetState;
  context?: LlmContextManifest;
}): Promise<T | null> {
  const config = getLlmConfig();
  if (!config) return null;
  const client = createOpenAIClient(config);
  const t0 = Date.now();
  try {
    const { completion, retryCount } = await createChatCompletionProfiled(client, {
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
      promptVersion: PROMPT_VERSION,
      estimatedCostUsd: estimateCost(usage?.prompt_tokens ?? null, usage?.completion_tokens ?? null),
      retryCount,
    });
    await recordContext(input.tracer, input.stage, input.context, input.budget);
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
      promptVersion: PROMPT_VERSION,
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
  context?: LlmContextManifest;
}): Promise<{ text: string; model: string } | null> {
  const config = getLlmConfig();
  if (!config) return null;
  const client = createOpenAIClient(config);
  const t0 = Date.now();
  try {
    const { completion, retryCount } = await createChatCompletionProfiled(client, {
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
      promptVersion: PROMPT_VERSION,
      estimatedCostUsd: estimateCost(usage?.prompt_tokens ?? null, usage?.completion_tokens ?? null),
      retryCount,
    });
    await recordContext(input.tracer, input.stage, input.context, input.budget);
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
      promptVersion: PROMPT_VERSION,
    });
    return null;
  }
}
