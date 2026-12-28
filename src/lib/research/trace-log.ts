import { mkdir, appendFile } from "fs/promises";
import path from "path";

export type ReadableStage = {
  stage: string;
  decision: string;
  latencyMs: number;
  status?: string;
};

export type ReadableCall = {
  stage: string;
  kind: string;
  model?: string | null;
  latencyMs: number;
  status?: string;
  error?: string | null;
};

const STAGE_TITLES: Record<string, string> = {
  follow_up_rewrite: "Follow-up rewrite",
  domain_gate: "Domain check",
  query_analysis: "Query analysis",
  rubric_selection: "Rubric selection",
  freeze_criteria: "Freeze criteria",
  query_planning: "Search planning",
  evidence_extraction: "Evidence extraction",
  evidence_matrix: "Evidence relevance",
  evidence_sufficiency: "Evidence sufficiency",
  gap_detection: "Gap detection",
  cache_lookup: "Paper cache",
  live_search: "Live arXiv search",
  candidate_ranking: "Candidate ranking",
  selective_fetch: "Paper fetch",
  adaptive_retrieval: "Adaptive retrieval",
  cache_write: "Cache write",
  synthesis: "Answer writing",
  revision: "Answer revision",
  verification: "Verification",
  citation_finalization: "Citation check",
};

function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function titleFor(stage: string): string {
  return STAGE_TITLES[stage] ?? stage.replace(/_/g, " ");
}

function splitCriteria(decision: string): string[] {
  return decision
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function humanDecision(stage: string, decision: string): string[] {
  if (stage === "follow_up_rewrite") {
    if (decision === "used original query") return ["Used the original question."];
    if (decision.startsWith("rewrote to:")) {
      return [`Rewrote the follow-up as: ${decision.slice("rewrote to:".length).trim()}`];
    }
    return [decision];
  }
  if (stage === "domain_gate") {
    return [
      decision === "in domain"
        ? "The question is about AI evaluation, so the search continued."
        : "The question is outside the evaluation corpus, so the answer was refused.",
    ];
  }
  if (stage === "query_analysis") {
    const intent = decision.match(/intent=([^;]+)/)?.[1];
    const domain = decision.match(/domain=([^;]+)/)?.[1];
    const objective = decision.match(/objective=(.+)$/)?.[1];
    return [
      intent ? `Intent: ${intent.replace(/_/g, " ")}` : decision,
      domain ? `Domain: ${domain}` : "",
      objective ? `Objective: ${objective}` : "",
    ].filter(Boolean);
  }
  if (stage === "rubric_selection" || stage === "freeze_criteria") {
    if (decision.startsWith("froze")) return ["Locked the selected rubric questions before retrieval."];
    const required: string[] = [];
    const supporting: string[] = [];
    for (const part of splitCriteria(decision)) {
      const [id, applicability] = part.split(":");
      if (applicability === "required") required.push(id);
      else if (applicability === "supporting") supporting.push(id);
    }
    return [
      required.length ? `Required: ${required.join(", ")}` : "Required: none",
      supporting.length ? `Supporting: ${supporting.join(", ")}` : "Supporting: none",
    ];
  }
  if (stage === "query_planning") {
    return [decision.replace("search queries", "local search queries")];
  }
  if (stage === "evidence_extraction") {
    return [decision.replace("criterion-linked evidence records", "passages were linked to rubric questions")];
  }
  if (stage === "evidence_matrix" || stage === "evidence_sufficiency") {
    return splitCriteria(decision).map((part) => {
      const [id, rest] = part.split(":");
      if (!rest) return part;
      const [status, fit] = rest.split("/");
      const fitText =
        fit === "direct" ? "direct fit" : fit === "indirect" ? "indirect fit" : fit === "none" ? "no fit" : "";
      return `${id}: ${status.replace(/_/g, " ")}${fitText ? `, ${fitText}` : ""}`;
    });
  }
  if (stage === "gap_detection") {
    return [
      decision === "no required gaps"
        ? "No required evidence gaps remained."
        : `Required gaps: ${decision}`,
    ];
  }
  if (stage === "cache_lookup") {
    return [decision === "cache miss" ? "The paper cache had no matching passages." : decision];
  }
  if (stage === "adaptive_retrieval") {
    return [
      decision === "required gaps closed"
        ? "External retrieval closed the required gaps."
        : decision.replace(/^unresolved /, "Still unresolved: "),
    ];
  }
  if (stage === "verification") {
    return [
      decision === "revision required"
        ? "The verifier asked for a revision."
        : decision === "accepted"
          ? "The verifier accepted the answer."
          : decision,
    ];
  }
  if (stage === "citation_finalization") {
    return [
      decision === "citation indexes valid"
        ? "Every citation number points at a retrieved passage."
        : "A citation number did not match the retrieved passages.",
    ];
  }
  return [decision];
}

export function formatReadableTrace(input: {
  id: string;
  createdAt: Date;
  question: string;
  pipeline: string;
  retrievalMode: string;
  mode: string;
  model: string | null;
  retrieveMs: number;
  generateMs: number;
  gaps: string[];
  stages: ReadableStage[];
  calls: ReadableCall[];
}): string {
  const lines = [
    `=== Query trace ${input.id} ===`,
    `Time: ${input.createdAt.toISOString()}`,
    `Question: ${input.question}`,
    `Pipeline: ${input.pipeline}`,
    `Retrieval: ${input.retrievalMode}`,
    `Result: ${input.mode}${input.model ? ` with ${input.model}` : ""}`,
    `Retrieval time: ${duration(input.retrieveMs)}`,
    `Answer time: ${duration(input.generateMs)}`,
    input.gaps.length ? `Remaining gaps: ${input.gaps.join(", ")}` : "Remaining gaps: none",
    "",
    "Steps",
  ];

  input.stages.forEach((stage, index) => {
    const status = stage.status && stage.status !== "ok" ? ` [${stage.status}]` : "";
    lines.push(`${index + 1}. ${titleFor(stage.stage)}${status} (${duration(stage.latencyMs)})`);
    for (const line of humanDecision(stage.stage, stage.decision)) {
      lines.push(`   ${line}`);
    }
  });

  lines.push("", "Backend calls");
  if (input.calls.length === 0) {
    lines.push("   None recorded.");
  } else {
    for (const call of input.calls) {
      const model = call.model ? ` using ${call.model}` : "";
      const error = call.error ? ` Error: ${call.error}` : "";
      lines.push(
        `   ${call.kind} during ${titleFor(call.stage).toLowerCase()}${model}: ${duration(call.latencyMs)}${error}`,
      );
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

export async function appendReadableTrace(text: string): Promise<void> {
  const dir = path.join(process.cwd(), "logs");
  await mkdir(dir, { recursive: true });
  await appendFile(path.join(dir, "chat-traces.log"), text, "utf8");
}
