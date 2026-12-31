import { mkdir, appendFile } from "fs/promises";
import path from "path";

export type ReadableStage = {
  stage: string;
  decision: string;
  latencyMs: number;
  status?: string;
  output?: unknown;
  spanId?: string;
  parentSpanId?: string | null;
  spanName?: string;
};

export type ReadableCall = {
  stage: string;
  kind: string;
  model?: string | null;
  latencyMs: number;
  status?: string;
  error?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  promptVersion?: string | null;
  estimatedCostUsd?: number | null;
  retryCount?: number | null;
};

type CriterionView = {
  id: string;
  applicability?: string;
  reason?: string;
  question?: string;
};

type EvidenceView = {
  title?: string;
  arxivId?: string | null;
  excerpt?: string;
  matchedRequirements?: string[];
};

type MatrixView = {
  criterionId: string;
  question?: string;
  applicability?: string;
  status?: string;
  notes?: string;
  evidenceScope?: string;
  contextFit?: string;
  missingEvidence?: string | null;
  evidence?: EvidenceView[];
};

const STAGE_TITLES: Record<string, string> = {
  follow_up_rewrite: "Follow-up rewrite",
  follow_up_resolution: "Follow-up resolution",
  search_execute: "Search execution",
  evidence_diff: "Evidence set diff",
  retrieval_stop: "Retrieval stop",
  claim_extract: "Claim extraction",
  claim_verify: "Claim verification",
  claim_reverify: "Claim re-verification",
  claim_lifecycle: "Claim lifecycle",
  llm_context: "LLM context manifest",
  domain_gate: "Domain check",
  query_analysis: "Query analysis",
  clarification: "Clarification",
  evidence_gain: "Evidence gain",
  verification_gate: "Verification gate",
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
  paper_chunk: "Paper blocks",
  paper_table_extract: "Paper tables",
  paper_passage_rank: "Passage ranking",
  paper_result_select: "Finding selection",
  evidence_phenomenon_classify: "Phenomenon fit",
  evidence_context_diff: "Evidence shown to each stage",
  supporting_search: "Supporting searches",
  stage_timing: "Time per stage",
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asCriteria(output: unknown): CriterionView[] {
  const record = asRecord(output);
  if (record && Array.isArray(record.criteria)) return asCriteria(record.criteria);
  if (!Array.isArray(output)) return [];
  return output.flatMap((item) => {
    const row = asRecord(item);
    if (!row || typeof row.id !== "string") return [];
    return [
      {
        id: row.id,
        applicability: typeof row.applicability === "string" ? row.applicability : undefined,
        reason: typeof row.reason === "string" ? row.reason : undefined,
        question: typeof row.question === "string" ? row.question : undefined,
      },
    ];
  });
}

function asMatrix(output: unknown): MatrixView[] {
  const record = asRecord(output);
  const rows = record && Array.isArray(record.rows) ? record.rows : Array.isArray(output) ? output : [];
  return rows.flatMap((item) => {
    const row = asRecord(item);
    if (!row || typeof row.criterionId !== "string") return [];
    const evidence = Array.isArray(row.evidence)
      ? row.evidence.flatMap((entry) => {
          const hit = asRecord(entry);
          if (!hit) return [];
          return [
            {
              title: typeof hit.title === "string" ? hit.title : undefined,
              arxivId: typeof hit.arxivId === "string" ? hit.arxivId : null,
              excerpt: typeof hit.excerpt === "string" ? hit.excerpt : undefined,
              matchedRequirements: Array.isArray(hit.matchedRequirements)
                ? hit.matchedRequirements.filter((value): value is string => typeof value === "string")
                : [],
            },
          ];
        })
      : [];
    return [
      {
        criterionId: row.criterionId,
        question: typeof row.question === "string" ? row.question : undefined,
        applicability: typeof row.applicability === "string" ? row.applicability : undefined,
        status: typeof row.status === "string" ? row.status : undefined,
        notes: typeof row.notes === "string" ? row.notes : undefined,
        evidenceScope: typeof row.evidenceScope === "string" ? row.evidenceScope : undefined,
        contextFit: typeof row.contextFit === "string" ? row.contextFit : undefined,
        missingEvidence: typeof row.missingEvidence === "string" ? row.missingEvidence : null,
        evidence,
      },
    ];
  });
}

function shortExcerpt(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  return compact.length > 180 ? `${compact.slice(0, 180)}…` : compact;
}

function statusLabel(status: string | undefined): string {
  return (status ?? "unknown").replace(/_/g, " ");
}

function fitLabel(fit: string | undefined): string {
  if (fit === "direct") return "direct fit";
  if (fit === "indirect") return "indirect fit";
  if (fit === "none") return "no fit";
  return fit ?? "";
}

function criterionLines(rows: CriterionView[]): string[] {
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(`${row.id}: ${statusLabel(row.applicability)}`);
    if (row.question) lines.push(`  Question: ${row.question}`);
    if (row.reason) {
      const why =
        row.applicability === "not_applicable"
          ? "Why not applicable"
          : row.applicability === "supporting"
            ? "Why supporting"
            : "Why required";
      lines.push(`  ${why}: ${row.reason}`);
    }
  }
  return lines;
}

function matrixLines(rows: MatrixView[], kind: "relevance" | "sufficiency"): string[] {
  const lines: string[] = [];
  for (const row of rows) {
    const fit = kind === "sufficiency" ? fitLabel(row.contextFit) : "";
    lines.push(`${row.criterionId}: ${statusLabel(row.status)}${fit ? `, ${fit}` : ""}`);
    if (row.question) lines.push(`  Question: ${row.question}`);
    if (row.status === "not_applicable" || row.applicability === "not_applicable") {
      lines.push(`  Why not applicable: ${row.notes || "This question was not selected for the query."}`);
      continue;
    }
    if (row.notes) lines.push(`  Why ${statusLabel(row.status)}: ${row.notes}`);
    if (kind === "sufficiency") {
      if (row.evidenceScope) lines.push(`  Evidence scope: ${row.evidenceScope.replace(/-/g, " ")}`);
      if (row.missingEvidence) lines.push(`  Still missing: ${row.missingEvidence}`);
    }
    const shown = (row.evidence ?? []).slice(0, 2);
    if (shown.length === 0 && row.status !== "missing") {
      lines.push("  Evidence: none attached.");
    }
    for (const hit of shown) {
      const paper = hit.arxivId ? ` (${hit.arxivId})` : "";
      lines.push(`  Evidence: ${hit.title ?? "untitled passage"}${paper}`);
      if (hit.matchedRequirements?.length) {
        lines.push(`    Matched: ${hit.matchedRequirements.join(", ")}`);
      }
      if (hit.excerpt) lines.push(`    ${shortExcerpt(hit.excerpt)}`);
    }
  }
  return lines;
}

function asRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter((row) => row !== null) : [];
}

function listOf(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join("; ") : "";
}

function rejectedClaimLines(value: unknown): string[] {
  return asRows(value).flatMap((row) => [
    row.claim ? `Rejected claim: ${String(row.claim)}` : "Rejected: the draft as a whole",
    `  Why: ${String(row.reason ?? "")}`,
    `  Checked against: ${listOf(row.passageIds) || "no passage named"}`,
  ]);
}

function rankedLines(rows: Record<string, unknown>[], limit: number): string[] {
  return rows.slice(0, limit).flatMap((row) => [
    `${String(row.label ?? row.id)} (${String(row.section ?? "")}): ${String(row.phenomenonFit ?? "not rated")}, score ${String(row.score)}${row.selectedAs ? `, selected as ${String(row.selectedAs)}` : ""}`,
    `  Why: ${listOf(row.reasons)}`,
  ]);
}

function paperLines(stage: string, decision: string, output: unknown): string[] | null {
  const result = asRecord(output);
  if (!result) return null;
  if (stage === "paper_chunk") {
    return [decision, ...asRows(result.sections).map((row) => `  ${String(row.section)}: ${String(row.blocks)} blocks`)];
  }
  if (stage === "paper_table_extract") {
    return [
      decision,
      ...asRows(result.tables).map(
        (row) =>
          `  ${String(row.label ?? "Unnumbered table")}: ${String(row.phenomenonFit ?? "not rated")}, ${row.selected ? "selected" : "not selected"}. ${shortExcerpt(String(row.caption ?? ""))}`,
      ),
    ];
  }
  if (stage === "supporting_search") {
    return [
      decision,
      listOf(result.ran) ? `  Ran: ${listOf(result.ran)}` : "",
      listOf(result.notRun) ? `  Not run: ${listOf(result.notRun)}` : "",
      `  Used by then: ${String(result.queriesUsed)} of ${String(result.maxSearchQueries)} searches, ${String(result.tokensUsed)} of ${String(result.tokenBudget)} tokens`,
    ].filter(Boolean);
  }
  if (stage === "stage_timing") {
    return [
      decision,
      ...asRows(result.phases).map((row) => {
        const calls = Number(row.modelCalls);
        const usage = calls ? `, ${calls} model ${calls === 1 ? "call" : "calls"}, ${String(row.promptTokens)}/${String(row.completionTokens)} tokens` : "";
        return `  ${String(row.phase).replace(/_/g, " ")}: ${duration(Number(row.ms))}${usage}`;
      }),
    ];
  }
  if (stage === "paper_passage_rank") return [decision, ...rankedLines(asRows(result.ranked), 15)];
  if (stage === "paper_result_select") {
    return [
      decision,
      ...asRows(result.passages).map(
        (row) => `  ${String(row.id)} ${String(row.role)}, ${String(row.section)}: ${String(row.phenomenonFit ?? "not rated")}. ${String(row.reason ?? "")}`,
      ),
      "Selected findings:",
      ...rankedLines(asRows(result.selected), 12),
      "Findings left out:",
      ...rankedLines(asRows(result.rejected), 12),
    ];
  }
  if (stage === "evidence_phenomenon_classify") {
    return [
      `Phenomenon: ${String(result.label ?? "")} (${listOf(result.rubricIds) || "no rubric"})`,
      decision,
      ...asRows(result.passages).map((row) => `  ${String(row.key)}: ${String(row.phenomenonFit)}. ${String(row.reason ?? "")}`),
    ];
  }
  if (stage === "evidence_context_diff") {
    return [
      decision,
      ...["sufficiency", "synthesis", "verification"].map((name) => {
        const context = asRecord(result[name]);
        const chars = Array.isArray(context?.passageChars) ? context.passageChars.reduce((sum, n) => sum + Number(n), 0) : 0;
        return `  ${name}: ${Array.isArray(context?.passageIds) ? context.passageIds.length : 0} passages, ${chars} characters`;
      }),
      listOf(result.onlySufficiency) ? `  Only in sufficiency: ${listOf(result.onlySufficiency)}` : "",
      listOf(result.onlyAnswer) ? `  Only in the answer: ${listOf(result.onlyAnswer)}` : "",
      listOf(result.shortened) ? `  Different length: ${listOf(result.shortened)}` : "",
    ].filter(Boolean);
  }
  return null;
}

function humanDecision(stage: string, decision: string, output: unknown): string[] {
  const paper = paperLines(stage, decision, output);
  if (paper) return paper;
  if (stage === "follow_up_rewrite" || stage === "follow_up_resolution") {
    const result = asRecord(output);
    if (result) {
      const lines = [
        `Classification: ${String(result.kind ?? "unknown").replace(/_/g, " ")}`,
        `Original query: ${String(result.originalQuery ?? "")}`,
        result.contextDependency ? "Prior context was used." : "Prior context was not used.",
        `Rewritten query: ${String(result.rewrittenQuery ?? "")}`,
      ];
      const rejected = Array.isArray(result.rejectedContext) ? result.rejectedContext : [];
      for (const item of rejected.slice(0, 4)) {
        const row = asRecord(item);
        if (!row) continue;
        lines.push(`Rejected context: ${String(row.content ?? "").slice(0, 140)}`);
        if (row.reason) lines.push(`  Why: ${String(row.reason)}`);
      }
      return lines;
    }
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
    const rows = asCriteria(output);
    if (rows.length) {
      if (stage === "freeze_criteria") {
        return [
          "Locked these rubric questions before retrieval.",
          ...rows.map((row) => `${row.id}: ${statusLabel(row.applicability)}`),
        ];
      }
      return criterionLines(rows);
    }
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
    const queries = Array.isArray(output) ? output : [];
    if (queries.length) {
      return queries.flatMap((item) => {
        const row = asRecord(item);
        if (!row) return [];
        return [
          `${String(row.id ?? "search")}: ${String(row.text ?? "")}`,
          row.criterionId ? `  Target rubric: ${String(row.criterionId)}` : `  Target: ${row.kind === "phenomenon" ? "the phenomenon" : "original question"}`,
          row.stage === "supporting" ? "  Runs after direct or broader evidence is found" : "",
          row.objective ? `  Objective: ${String(row.objective)}` : "",
        ].filter(Boolean);
      });
    }
    return [decision.replace("search queries", "local search queries")];
  }
  if (stage === "search_execute") {
    const result = asRecord(output);
    if (!result) return [decision];
    const top = Array.isArray(result.topPassages) ? result.topPassages : [];
    return [
      `Search ${String(result.searchId ?? "")}: ${String(result.query ?? "")}`,
      `Candidates: ${String(result.candidateCount ?? 0)}`,
      ...top.slice(0, 3).map((item) => {
        const row = asRecord(item);
        return row ? `  ${String(row.citationKey ?? row.id)} score ${String(row.score ?? "")}` : "";
      }).filter(Boolean),
    ];
  }
  if (stage === "evidence_diff") {
    const result = asRecord(output);
    if (!result) return [decision];
    const added = Array.isArray(result.addedIds) ? result.addedIds.length : 0;
    const removed = Array.isArray(result.removedIds) ? result.removedIds.length : 0;
    return [
      decision,
      `Added passages: ${added}`,
      `Removed passages: ${removed}`,
      result.reason ? String(result.reason) : "",
    ].filter(Boolean);
  }
  if (stage === "claim_verify" || stage === "claim_reverify") {
    return [decision, ...rejectedClaimLines(asRecord(output)?.rejected)];
  }
  if (stage === "claim_lifecycle" || stage === "claim_extract") {
    return [decision];
  }
  if (stage === "llm_context") {
    const result = asRecord(output);
    const ids = result && Array.isArray(result.evidenceIds) ? result.evidenceIds.map(String) : [];
    return [
      decision,
      ids.length ? `Evidence ids: ${ids.slice(0, 8).join(", ")}` : "Evidence ids: none",
    ];
  }
  if (stage === "evidence_extraction") {
    return [decision.replace("criterion-linked evidence records", "passages were linked to rubric questions")];
  }
  if (stage === "evidence_matrix" || stage === "evidence_sufficiency") {
    const rows = asMatrix(output);
    if (rows.length) return matrixLines(rows, stage === "evidence_sufficiency" ? "sufficiency" : "relevance");
    return splitCriteria(decision).map((part) => {
      const [id, rest] = part.split(":");
      if (!rest) return part;
      const [status, fit] = rest.split("/");
      const fitText = fitLabel(fit);
      return `${id}: ${statusLabel(status)}${fitText ? `, ${fitText}` : ""}`;
    });
  }
  if (stage === "gap_detection") {
    const gaps = asCriteria(output);
    if (decision === "no required gaps" && gaps.length === 0) {
      return ["No required evidence gaps remained."];
    }
    if (gaps.length) {
      return [
        "Required gaps:",
        ...gaps.flatMap((gap) => [
          `${gap.id}: ${gap.question ?? "required criterion still open"}`,
          gap.reason ? `  Why still required: ${gap.reason}` : "",
        ]).filter(Boolean),
      ];
    }
    return [`Required gaps: ${decision}`];
  }
  if (stage === "selective_fetch") {
    const result = asRecord(output);
    if (!result) return [decision];
    const extraction = result.extraction && asRecord(result.extraction) ? asRecord(result.extraction) : null;
    const lines = [
      decision,
      `Fetch result: ${String(result.fetchResult ?? "unknown")}`,
      result.selectedSections ? `Selected sections: ${(result.selectedSections as string[]).join(", ")}` : "",
    ].filter(Boolean);
    if (extraction) {
      lines.push(`Requested: ${String(extraction.requestedUrl ?? "")}`);
      lines.push(`Final URL: ${String(extraction.finalUrl ?? "")}`);
      lines.push(`HTTP: ${String(extraction.httpStatus ?? "")} | Parser: ${String(extraction.parser ?? "")}`);
      lines.push(`Status: ${String(extraction.status ?? "")} | Chars: ${String(extraction.extractedCharCount ?? "")}`);
      if (extraction.fallbackReason) lines.push(`Fallback: ${String(extraction.fallbackReason)}`);
      const rejected = Array.isArray(extraction.metadataSectionsRejected)
        ? extraction.metadataSectionsRejected
        : [];
      if (rejected.length) lines.push(`Rejected metadata: ${rejected.slice(0, 6).join(", ")}`);
      const scientific = Array.isArray(extraction.scientificSectionsDetected)
        ? extraction.scientificSectionsDetected
        : [];
      if (scientific.length) lines.push(`Scientific sections: ${scientific.slice(0, 8).join(", ")}`);
      lines.push(
        `Methods: ${extraction.methodsAvailable ? "yes" : "no"}; Results: ${extraction.resultsAvailable ? "yes" : "no"}; Tables: ${String(extraction.tableCount ?? 0)}`,
      );
    }
    return lines.filter(Boolean);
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
    const result = asRecord(output);
    const lines = [
      decision === "revision required"
        ? "The verifier asked for a revision."
        : decision === "accepted"
          ? "The verifier accepted the answer."
          : decision,
    ];
    if (result && typeof result.notes === "string" && result.notes.trim()) {
      lines.push(`Why: ${result.notes.trim()}`);
    }
    if (result && Array.isArray(result.unsupportedClaims) && result.unsupportedClaims.length) {
      lines.push(...rejectedClaimLines(result.unsupportedClaims));
    }
    return lines;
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
    const span = stage.spanName ? ` [${stage.spanName}]` : "";
    lines.push(`${index + 1}. ${titleFor(stage.stage)}${span}${status} (${duration(stage.latencyMs)})`);
    for (const line of humanDecision(stage.stage, stage.decision, stage.output)) {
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
      const tokens =
        call.promptTokens != null || call.completionTokens != null
          ? ` tokens ${call.promptTokens ?? 0}/${call.completionTokens ?? 0}`
          : "";
      const cost = call.estimatedCostUsd != null ? ` cost $${call.estimatedCostUsd.toFixed(4)}` : "";
      lines.push(
        `   ${call.kind} during ${titleFor(call.stage).toLowerCase()}${model}: ${duration(call.latencyMs)}${tokens}${cost}${error}`,
      );
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

export async function appendReadableTrace(text: string): Promise<void> {
  const dir = process.env.EVALSPULSE_TRACE_DIR?.trim() || path.join(process.cwd(), "logs");
  await mkdir(dir, { recursive: true });
  await appendFile(path.join(dir, "chat-traces.log"), text, "utf8");
}
