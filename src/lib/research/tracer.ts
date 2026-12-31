import { prisma } from "@/lib/db/prisma";
import { shouldStoreChatQueries } from "@/lib/chat/session";
import { getResearchBudgets } from "@/lib/research/budgets";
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
  promptVersion?: string | null;
  estimatedCostUsd?: number | null;
  retryCount?: number | null;
  status?: string;
  error?: string | null;
};

const SPAN_NAMES: Record<string, string> = {
  follow_up_resolution: "query.resolve_context",
  query_analysis: "query.analyze",
  rubric_selection: "rubric.select",
  query_planning: "search.plan",
  search_execute: "search.execute",
  candidate_ranking: "candidate.rank",
  selective_fetch: "paper.fetch",
  paper_chunk: "paper.chunk",
  paper_table_extract: "paper.table.extract",
  paper_passage_rank: "paper.passage.rank",
  paper_result_select: "paper.result.select",
  evidence_phenomenon_classify: "evidence.phenomenon.classify",
  evidence_context_diff: "evidence.context.diff",
  supporting_search: "search.supporting",
  stage_timing: "query.timing",
  evidence_extraction: "passage.select",
  evidence_matrix: "evidence.assess",
  evidence_sufficiency: "sufficiency.check",
  evidence_diff: "evidence.diff",
  synthesis: "answer.generate",
  claim_extract: "claim.extract",
  verification: "answer.verify",
  claim_verify: "claim.verify",
  revision: "answer.revise",
  claim_reverify: "claim.reverify",
  claim_lifecycle: "answer.finalize",
  verification_gate: "unsupported_claim.audit",
};

async function exportSpans(spans: Array<Record<string, unknown>>): Promise<void> {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!endpoint || spans.length === 0) return;
  try {
    await fetch(endpoint.replace(/\/$/, "") + "/v1/traces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans }] }] }),
    });
  } catch (err) {
    console.error("Failed to export research spans", err);
  }
}

export type TraceStageInput = {
  stage: string;
  moduleName: string;
  inputSummary: string;
  decision: string;
  output?: unknown;
  latencyMs: number;
  status?: string;
};

export type PhaseTiming = { phase: string; ms: number; modelCalls: number; promptTokens: number; completionTokens: number };

/** Runs a step and charges its time and tokens to a named phase. */
export function inPhase<T>(tracer: QueryTracer | undefined, phase: string, run: () => Promise<T>): Promise<T> {
  return tracer ? tracer.during(phase, run) : run();
}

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
  private rootSpanId = `span_${Math.random().toString(36).slice(2, 10)}`;
  private spanCount = 0;

  private readonly startedAt = Date.now();
  private phase = "other";
  private phaseStartedAt = this.startedAt;
  private phases = new Map<string, PhaseTiming>();

  constructor(sessionId: string, persist: boolean) {
    this.sessionId = sessionId;
    this.persist = persist;
    this.storeText = shouldStoreChatQueries();
  }

  get id(): string | null {
    return this.traceId;
  }

  private current(): PhaseTiming {
    const known = this.phases.get(this.phase);
    if (known) return known;
    const created = { phase: this.phase, ms: 0, modelCalls: 0, promptTokens: 0, completionTokens: 0 };
    this.phases.set(this.phase, created);
    return created;
  }

  private switchPhase(phase: string) {
    const now = Date.now();
    this.current().ms += now - this.phaseStartedAt;
    this.phase = phase;
    this.phaseStartedAt = now;
  }

  /** A nested phase pauses the outer one, so the phases add up to the whole run. */
  async during<T>(phase: string, run: () => Promise<T>): Promise<T> {
    const outer = this.phase;
    this.switchPhase(phase);
    try {
      return await run();
    } finally {
      this.switchPhase(outer);
    }
  }

  private async recordTiming(): Promise<void> {
    this.switchPhase(this.phase);
    const totalMs = Date.now() - this.startedAt;
    const { latencyBudgetMs, tokenBudget } = getResearchBudgets();
    const phases = [...this.phases.values()].sort((a, b) => b.ms - a.ms);
    const tokens = phases.reduce((sum, row) => sum + row.promptTokens + row.completionTokens, 0);
    await this.stage({
      stage: "stage_timing",
      moduleName: "tracer",
      inputSummary: `${phases.length} phases`,
      decision: `${(totalMs / 1000).toFixed(1)} s and ${tokens} tokens in total; local searches stop at ${(latencyBudgetMs / 1000).toFixed(0)} s or ${tokenBudget} tokens`,
      output: { totalMs, latencyBudgetMs, tokens, tokenBudget, phases },
      latencyMs: totalMs,
    });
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
    this.spanCount += 1;
    const spanId = `${this.rootSpanId}_${this.spanCount}`;
    this.stages.push({
      stage: input.stage,
      decision: input.decision,
      latencyMs: input.latencyMs,
      status: input.status ?? "ok",
      output: input.output,
      spanId,
      parentSpanId: this.rootSpanId,
      spanName: SPAN_NAMES[input.stage] ?? input.stage,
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
        outputJson: JSON.stringify({
        spanId,
        parentSpanId: this.rootSpanId,
        spanName: SPAN_NAMES[input.stage] ?? input.stage,
        detail: input.output ?? {},
      }),
        latencyMs: input.latencyMs,
        status: input.status ?? "ok",
      },
    });
  }

  async call(input: TraceCallInput): Promise<void> {
    if (input.kind === "llm") {
      const phase = this.current();
      phase.modelCalls += 1;
      phase.promptTokens += input.promptTokens ?? 0;
      phase.completionTokens += input.completionTokens ?? 0;
    }
    this.calls.push({
      stage: input.stage,
      kind: input.kind,
      model: input.model ?? null,
      latencyMs: input.latencyMs,
      status: input.status ?? "ok",
      error: input.error ?? null,
      promptTokens: input.promptTokens ?? null,
      completionTokens: input.completionTokens ?? null,
      promptVersion: input.promptVersion ?? null,
      estimatedCostUsd: input.estimatedCostUsd ?? null,
      retryCount: input.retryCount ?? null,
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
    await this.recordTiming();
    const gaps = Array.isArray(input.gaps) ? input.gaps.map(String) : [];
    if (this.traceId) {
      await exportSpans(
        this.stages.map((stage) => ({
          traceId: this.traceId,
          spanId: stage.spanId,
          parentSpanId: stage.parentSpanId,
          name: stage.spanName ?? stage.stage,
        })),
      );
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
