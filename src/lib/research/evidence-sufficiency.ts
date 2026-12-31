import type {
  ContextFit,
  EvidenceMatrix,
  EvidenceScope,
  MatrixRow,
  QueryProfile,
  SelectedCriterion,
} from "@/lib/research/types";
import type { EvidenceHit } from "@/lib/kb/retrieve";
import { passageNumbers, passageText, selectAnswerPassages } from "@/lib/research/answer-passages";
import { completeJson } from "@/lib/research/llm";
import type { QueryTracer } from "@/lib/research/tracer";
import type { BudgetState } from "@/lib/research/budgets";
import { inferNamedDomains, primaryDomain } from "@/lib/research/query-analyzer";

const DOMAIN_EVIDENCE: Record<string, RegExp> = {
  healthcare:
    /\b(health\s*care|healthcare|clinical (?:evaluation|setting|nlp|llm|trial)|medical (?:evaluation|llm|ai|nlp)|biomedical evaluation)\b/i,
  RAG: /\b(rag|retrieval[- ]augmented|retrieved context)\b/i,
  aerospace: /\b(aerospace|aviation|aircraft|avionics)\b/i,
};

export function queryDomains(query: string, profile: QueryProfile): string[] {
  const named = inferNamedDomains(`${query} ${profile.evaluation_objective} ${profile.target}`);
  if (named.length) return named;
  if (profile.domains?.length) return profile.domains;
  if (profile.domain && profile.domain !== "unspecified" && profile.domain !== "general") {
    return [profile.domain];
  }
  return [];
}

export function queryDomain(query: string, profile: QueryProfile): string {
  const domains = queryDomains(query, profile);
  return domains.length ? primaryDomain(domains) : "general";
}

export function applicationDomains(domains: string[]): string[] {
  const application = domains.filter((domain) => domain !== "RAG" && domain !== "general");
  return application.length ? application : domains.filter((domain) => domain !== "general");
}

function domainPattern(domain: string): RegExp | null {
  if (!domain || domain === "general") return null;
  return DOMAIN_EVIDENCE[domain] ?? new RegExp(`\\b${domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
}

export function evidenceStudiesDomain(row: MatrixRow, domain: string): boolean {
  const pattern = domainPattern(domain);
  if (!pattern) return true;
  return row.evidence.some((item) => pattern.test(item.title) || pattern.test(item.excerpt));
}

function evidenceStudiesDomains(row: MatrixRow, domains: string[]): boolean {
  const required = applicationDomains(domains);
  if (required.length === 0) return true;
  return required.every((domain) => evidenceStudiesDomain(row, domain));
}

function capDomainMismatch(row: MatrixRow, domain: string, domains: string[] = domain && domain !== "general" ? [domain] : []): MatrixRow {
  if (row.applicability === "not_applicable" || row.status === "not_applicable") return row;
  if (!domain || domain === "general") {
    return {
      ...row,
      evidenceScope: row.evidence.length ? "general" : "none",
      contextFit: row.evidence.length ? "direct" : "none",
      missingEvidence: row.status === "supported" ? null : row.missingEvidence,
    };
  }
  if (evidenceStudiesDomains(row, domains.length ? domains : [domain])) {
    return {
      ...row,
      evidenceScope: "target-domain",
      contextFit: row.status === "supported" ? "direct" : "indirect",
      missingEvidence:
        row.status === "supported"
          ? null
          : row.missingEvidence ?? `${domain}-specific evidence for ${row.criterionId}`,
    };
  }
  const status = row.evidence.length === 0 ? "missing" : row.status === "conflicting" ? "conflicting" : "partial";
  const missingEvidence = `${domain}-specific evidence was not found for ${row.criterionId}: ${row.question}`;
  return {
    ...row,
    status,
    evidenceScope: row.evidence.length ? "general" : "none",
    contextFit: row.evidence.length ? "indirect" : "none",
    missingEvidence,
    notes: row.notes.includes("Scope is general")
      ? row.notes
      : `${row.notes} Scope is general; ${missingEvidence}.`,
  };
}

type LlmSufficiency = {
  criteria?: Array<{
    id?: string;
    status?: string;
    contextFit?: string;
    evidenceScope?: string;
    missingEvidence?: string | null;
    reason?: string | null;
  }>;
};

function asStatus(value: string | undefined, fallback: MatrixRow["status"]): MatrixRow["status"] {
  if (
    value === "supported" ||
    value === "partial" ||
    value === "missing" ||
    value === "conflicting"
  ) {
    return value;
  }
  return fallback;
}

function asFit(value: string | undefined, fallback: ContextFit): ContextFit {
  if (value === "direct" || value === "indirect" || value === "none") return value;
  return fallback;
}

function asScope(value: string | undefined, fallback: EvidenceScope): EvidenceScope {
  if (value === "general" || value === "adjacent" || value === "target-domain" || value === "none") {
    return value;
  }
  return fallback;
}

export async function applySufficiency(input: {
  query: string;
  profile: QueryProfile;
  selected: SelectedCriterion[];
  matrix: EvidenceMatrix;
  hits: EvidenceHit[];
  tracer?: QueryTracer;
  budget?: BudgetState;
}): Promise<EvidenceMatrix> {
  const t0 = Date.now();
  const domains = queryDomains(input.query, input.profile);
  const domain = queryDomain(input.query, input.profile);
  let rows = input.matrix.rows.map((row) => capDomainMismatch(row, domain, domains));

  const required = rows.filter((row) => row.applicability === "required");
  const passages = selectAnswerPassages(input.hits, { rows });
  const context = {
    passageIds: passages.map((hit) => hit.chunkId),
    passageChars: passages.map((hit) => passageText(hit).length),
  };
  const llm = await completeJson<LlmSufficiency>({
    stage: "evidence_sufficiency",
    tracer: input.tracer,
    budget: input.budget,
    system: [
      "Judge whether the retrieved passages answer each rubric criterion for this query.",
      "Each criterion lists the numbers of the passages linked to it; the other passages may help too.",
      "supported means the passages answer the criterion in the query's domain and task.",
      "partial means the passages are relevant but do not establish the criterion for this query.",
      "missing means the passages do not address the criterion.",
      "fit=broader means the study changed more than the query asks about. Its result can still support the criterion if the reason says what it cannot show.",
      "A general evaluation paper does not establish a domain-specific protocol.",
      "Return JSON {criteria:[{id, status, contextFit, evidenceScope, missingEvidence, reason}]}.",
      "reason is one sentence saying why the passages do or do not establish the criterion for this query.",
    ].join(" "),
    user: JSON.stringify({
      query: input.query,
      domain,
      domains,
      passages: passages.map((hit, index) => ({
        n: index + 1,
        title: hit.title,
        section: hit.sectionPath,
        ...(hit.phenomenonFit ? { fit: hit.phenomenonFit } : {}),
        text: passageText(hit),
      })),
      criteria: required.map((row) => ({
        id: row.criterionId,
        question: row.question,
        relevanceStatus: row.status,
        passages: passageNumbers(row, passages),
      })),
    }),
    context: {
      evidenceIds: context.passageIds,
      excerptChars: context.passageChars,
      truncated: input.hits.length > passages.length || passages.some((hit) => hit.text.length > passageText(hit).length),
    },
  });

  if (llm?.criteria?.length) {
    const byId = new Map(llm.criteria.map((item) => [String(item.id ?? ""), item]));
    rows = rows.map((row) => {
      const judged = byId.get(row.criterionId);
      if (!judged || row.applicability !== "required") return row;
      return {
        ...row,
        status: asStatus(judged.status, row.status),
        contextFit: asFit(judged.contextFit, row.contextFit),
        evidenceScope: asScope(judged.evidenceScope, row.evidenceScope),
        missingEvidence:
          judged.missingEvidence === undefined ? row.missingEvidence : judged.missingEvidence,
        notes: judged.reason?.trim() ? judged.reason.trim() : row.notes,
      };
    });
  }

  rows = rows.map((row) => capDomainMismatch(row, domain, domains));
  const matrix = { rows, context };
  await input.tracer?.stage({
    stage: "evidence_sufficiency",
    moduleName: "evidenceSufficiency",
    inputSummary: `${input.query} domain=${domains.join("+") || domain}`,
    decision: rows
      .filter((row) => row.applicability !== "not_applicable")
      .map((row) => `${row.criterionId}:${row.status}/${row.contextFit}`)
      .join(", "),
    output: matrix,
    latencyMs: Date.now() - t0,
  });
  return matrix;
}
