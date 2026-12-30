import type { QueryProfile } from "@/lib/research/types";
import { completeJson } from "@/lib/research/llm";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";
import { decomposeQuery } from "@/lib/research/query-decomposition";

const INTENTS = [
  "evaluator_selection",
  "evaluator_comparison",
  "evaluator_reliability",
  "metric_selection",
  "failure_detection",
  "failure_analysis",
  "evaluation_design",
  "protocol_design",
];

function heuristicProfile(query: string): QueryProfile {
  const q = query.toLowerCase();
  let intent = "evaluation_design";
  if (/\b(precision|recall|metrics?|kappa|agreement|error bars?)\b/.test(q)) {
    intent = "metric_selection";
  }
  if (
    /\b(reliable|reliability|bias|trust|calibrat(?:e|ed|ion)?|consistent|consistency|repeat(?:ed|ability)?)\b/.test(q) ||
    /\b(position bias|order bias|answer order|response order|order of (?:the |two )?answers)\b/.test(q) ||
    (/\bswap(?:ping)?\b/.test(q) && /\b(order|answers?|judge|verdict)\b/.test(q))
  ) {
    intent = "evaluator_reliability";
  }
  if (/\blong[- ]context\b/.test(q) && /\bposition\b/.test(q)) {
    intent = "failure_analysis";
  }
  if (/\b(compare|versus|vs\.?|comparable)\b/.test(q)) intent = "evaluator_comparison";
  if (/\b(hallucinations?|failure detection|false positives?|false negatives?)\b/.test(q)) {
    intent = "failure_detection";
  }
  if (/\b(why did|failure analysis|root cause|fail on)\b/.test(q)) intent = "failure_analysis";
  if (/\b(protocol|abstain|aggregat|sample|coverage)\b/.test(q)) intent = "protocol_design";
  if (
    /\b(which judge|which evaluator|gpt-4 as a reliable)\b/.test(q) ||
    (/\bshould i use\b/.test(q) && /\b(judge|evaluator)\b/.test(q))
  ) {
    intent = "evaluator_selection";
  }
  if (/\bgpt-4\b/.test(q) && /\breliable evaluator\b/.test(q)) {
    intent = "evaluator_selection";
  }

  const evaluatorMatch = query.match(
    /\b(GPT-4o?|GPT-3\.5|Claude|Llama|Gemini|LLM[- ]as[- ]a[- ]judge|G-Eval)\b/i,
  );
  return {
    intent,
    target: /\brag\b/i.test(query) ? "RAG_response" : "model_output",
    evaluator: evaluatorMatch?.[1] ?? "unspecified",
    evaluation_objective: /^what is\b/i.test(query.trim())
      ? "definition"
      : /\bhallucinations?\b/i.test(query)
        ? "hallucination_detection"
        : /\binstruction\b/i.test(query)
          ? "instruction_following"
          : "unspecified",
    domain: primaryDomain(inferNamedDomains(query)),
    domains: inferNamedDomains(query),
    task: /\bdetect(?:ion|ing|s|ed)?\b/.test(q) ? "failure_detection" : "evaluation",
    requires_empirical_evidence: !/^what is\b/i.test(query.trim()),
    ...decomposeQuery(query),
  };
}

export function inferNamedDomains(query: string): string[] {
  const domains: string[] = [];
  if (/\b(health\s*care|healthcare|clinical|clinician|medical|medicine|patients?|hospitals?)\b/i.test(query)) {
    domains.push("healthcare");
  }
  if (/\b(aerospace|aviation|aircraft|avionics)\b/i.test(query)) domains.push("aerospace");
  if (/\brag\b/i.test(query)) domains.push("RAG");
  return domains;
}

export function primaryDomain(domains: string[]): string {
  return domains.find((domain) => domain !== "RAG") ?? domains[0] ?? "general";
}

export function inferNamedDomain(query: string): string | null {
  const domains = inferNamedDomains(query);
  return domains.length ? primaryDomain(domains) : null;
}

function stringList(value: unknown, fallback: string[] | undefined): string[] {
  if (!Array.isArray(value)) return fallback ?? [];
  const items = value.map((item) => String(item).trim()).filter(Boolean);
  return items.length ? items : (fallback ?? []);
}

function normalizeProfile(raw: Partial<QueryProfile>, fallback: QueryProfile): QueryProfile {
  const intent = INTENTS.includes(String(raw.intent))
    ? String(raw.intent)
    : fallback.intent;
  return {
    intent,
    target: String(raw.target || fallback.target),
    evaluator: String(raw.evaluator || fallback.evaluator),
    evaluation_objective: String(
      raw.evaluation_objective || fallback.evaluation_objective,
    ),
    domain: fallback.domain !== "general" ? fallback.domain : String(raw.domain || fallback.domain),
    domains: fallback.domains.length
      ? fallback.domains
      : String(raw.domain || "")
          .split(/,| and /)
          .map((domain) => domain.trim())
          .filter((domain) => domain && domain !== "general" && domain !== "unspecified"),
    task: String(raw.task || fallback.task),
    requires_empirical_evidence:
      typeof raw.requires_empirical_evidence === "boolean"
        ? raw.requires_empirical_evidence
        : fallback.requires_empirical_evidence,
    researchTarget: stringList(raw.researchTarget, fallback.researchTarget),
    applicationType: stringList(raw.applicationType, fallback.applicationType),
    phenomenon: stringList(raw.phenomenon, fallback.phenomenon),
    independentVariables: stringList(raw.independentVariables, fallback.independentVariables),
    dependentVariables: stringList(raw.dependentVariables, fallback.dependentVariables),
    controlVariables: stringList(raw.controlVariables, fallback.controlVariables),
    expectedEvidenceTypes: stringList(raw.expectedEvidenceTypes, fallback.expectedEvidenceTypes),
    relatedPhenomena: stringList(raw.relatedPhenomena, fallback.relatedPhenomena),
    excludedTargets: stringList(raw.excludedTargets, fallback.excludedTargets),
    missingInformation: stringList(raw.missingInformation, fallback.missingInformation),
  };
}

export async function analyzeQuery(
  query: string,
  options?: { tracer?: QueryTracer; budget?: BudgetState },
): Promise<QueryProfile> {
  const t0 = Date.now();
  const fallback = heuristicProfile(query);
  const parsed = await completeJson<Partial<QueryProfile>>({
    stage: "query_analysis",
    tracer: options?.tracer,
    budget: options?.budget,
    system: [
      "Extract a structured evaluation-research profile.",
      "Return JSON with keys intent, target, evaluator, evaluation_objective, domain, task, requires_empirical_evidence, researchTarget, applicationType, phenomenon, independentVariables, dependentVariables, controlVariables, expectedEvidenceTypes, relatedPhenomena, excludedTargets, missingInformation.",
      `intent must be one of: ${INTENTS.join(", ")}.`,
      "domain is the application setting named by the query, such as healthcare, RAG, or general.",
      "researchTarget is the system or method under study. phenomenon is the property being tested. Keep application type, such as RAG, separate from the application domain.",
    ].join(" "),
    user: query,
  });
  const profile = parsed ? normalizeProfile(parsed, fallback) : fallback;
  await options?.tracer?.stage({
    stage: "query_analysis",
    moduleName: "queryAnalyzer",
    inputSummary: query,
    decision: `intent=${profile.intent}; target=${(profile.researchTarget ?? []).join("+") || profile.target}; phenomenon=${(profile.phenomenon ?? []).join("+") || "unspecified"}; domain=${profile.domains.join("+") || profile.domain}; objective=${profile.evaluation_objective}`,
    output: profile,
    latencyMs: Date.now() - t0,
  });
  return profile;
}
