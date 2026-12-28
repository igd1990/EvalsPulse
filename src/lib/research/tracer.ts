import { prisma } from "@/lib/db/prisma";
import { shouldStoreChatQueries } from "@/lib/chat/session";
import {
  appendReadableTrace,
  formatReadableTrace,
  type ReadableCall,
  type ReadableStage,
} from "@/lib/research/trace-log";

const REDACTED = "[redacted]";

export type TraceCallInput = {
  stage: string;
  kind: "llm" | "embed" | "retrieve" | "fetch";
  provider?: string | null;
  model?: string | null;
  prompt?: string | null;
  response?: string | null;
  latencyMs: number;
  promptTokens?: number | null;
  completionTokens?: number | null;
  status?: string;
  error?: string | null;
};

export type TraceStageInput = {
  stage: string;
  moduleName: string;
  inputSummary: string;
  decision: string;
  output?: unknown;
  latencyMs: number;
  status?: string;
};

export class QueryTracer {
  readonly sessionId: string;
  readonly persist: boolean;
  private traceId: string | null = null;
  private ordinal = 0;
  private storeText: boolean;
  private question = "";
  private pipeline = "";
  private retrievalMode = "";
  private stages: ReadableStage[] = [];
  private calls: ReadableCall[] = [];

  constructor(sessionId: string, persist: boolean) {
    this.sessionId = sessionId;
    this.persist = persist;
    this.storeText = shouldStoreChatQueries();
  }

  get id(): string | null {
    return this.traceId;
  }

  private text(value: string | null | undefined): string | null {
    if (value == null) return null;
    return this.storeText ? value : REDACTED;
  }

  async start(input: {
    question: string;
    retrievalQuery: string;
    rewrittenQuery?: string | null;
    filters?: unknown;
    pipeline: string;
    retrievalMode: string;
  }): Promise<string | null> {
    this.question = this.text(input.question) ?? REDACTED;
    this.pipeline = input.pipeline;
    this.retrievalMode = input.retrievalMode;
    if (!this.persist) return null;
    const trace = await prisma.chatTrace.create({
      data: {
        sessionId: this.sessionId,
        question: this.text(input.question) ?? REDACTED,
        retrievalQuery: this.text(input.retrievalQuery) ?? REDACTED,
        rewrittenQuery: this.text(input.rewrittenQuery ?? input.retrievalQuery),
        filtersJson: JSON.stringify(input.filters ?? {}),
        pipeline: input.pipeline,
        retrievalMode: input.retrievalMode,
        mode: "running",
        status: "running",
        retrieveMs: 0,
        generateMs: 0,
        evidenceJson: "[]",
      },
    });
    this.traceId = trace.id;
    return trace.id;
  }

  async stage(input: TraceStageInput): Promise<void> {
    this.stages.push({
      stage: input.stage,
      decision: input.decision,
      latencyMs: input.latencyMs,
      status: input.status ?? "ok",
      output: input.output,
    });
    if (!this.persist || !this.traceId) return;
    this.ordinal += 1;
    await prisma.chatTraceStage.create({
      data: {
        traceId: this.traceId,
        ordinal: this.ordinal,
        stage: input.stage,
        moduleName: input.moduleName,
        inputSummary: this.storeText ? input.inputSummary.slice(0, 2000) : REDACTED,
        decision: input.decision.slice(0, 2000),
        outputJson: JSON.stringify(input.output ?? {}),
        latencyMs: input.latencyMs,
        status: input.status ?? "ok",
      },
    });
  }

  async call(input: TraceCallInput): Promise<void> {
    this.calls.push({
      stage: input.stage,
      kind: input.kind,
      model: input.model ?? null,
      latencyMs: input.latencyMs,
      status: input.status ?? "ok",
      error: input.error ?? null,
    });
    if (!this.persist || !this.traceId) return;
    await prisma.chatTraceCall.create({
      data: {
        traceId: this.traceId,
        stage: input.stage,
        kind: input.kind,
        provider: input.provider ?? null,
        model: input.model ?? null,
        prompt: this.text(input.prompt ?? null),
        response: this.text(input.response ?? null),
        latencyMs: input.latencyMs,
        promptTokens: input.promptTokens ?? null,
        completionTokens: input.completionTokens ?? null,
        status: input.status ?? "ok",
        error: input.error ?? null,
      },
    });
  }

  async finish(input: {
    mode: string;
    status: string;
    model: string | null;
    retrieveMs: number;
    generateMs: number;
    answer: string;
    evidence: unknown;
    profile?: unknown;
    criteria?: unknown;
    matrix?: unknown;
    verification?: unknown;
    claims?: unknown;
    gaps?: unknown;
  }): Promise<string | null> {
    const gaps = Array.isArray(input.gaps) ? input.gaps.map(String) : [];
    if (this.traceId) {
      try {
        await appendReadableTrace(
          formatReadableTrace({
            id: this.traceId,
            createdAt: new Date(),
            question: this.question,
            pipeline: this.pipeline,
            retrievalMode: this.retrievalMode,
            mode: input.mode,
            model: input.model,
            retrieveMs: input.retrieveMs,
            generateMs: input.generateMs,
            gaps,
            stages: this.stages,
            calls: this.calls,
          }),
        );
      } catch (err) {
        console.error("Failed to write chat trace log", err);
      }
    }
    if (!this.persist || !this.traceId) return this.traceId;
    await prisma.chatTrace.update({
      where: { id: this.traceId },
      data: {
        mode: input.mode,
        status: input.status,
        model: input.model,
        retrieveMs: input.retrieveMs,
        generateMs: input.generateMs,
        answer: this.text(input.answer),
        evidenceJson: JSON.stringify(input.evidence ?? []),
        profileJson: input.profile ? JSON.stringify(input.profile) : null,
        criteriaJson: input.criteria ? JSON.stringify(input.criteria) : null,
        matrixJson: input.matrix ? JSON.stringify(input.matrix) : null,
        verificationJson: input.verification ? JSON.stringify(input.verification) : null,
        claimsJson: input.claims ? JSON.stringify(input.claims) : null,
        gapsJson: input.gaps ? JSON.stringify(input.gaps) : null,
      },
    });
    return this.traceId;
  }
}

export async function loadTraceDetail(traceId: string) {
  return prisma.chatTrace.findUnique({
    where: { id: traceId },
    include: {
      stages: { orderBy: { ordinal: "asc" } },
      calls: { orderBy: { createdAt: "asc" } },
    },
  });
}
