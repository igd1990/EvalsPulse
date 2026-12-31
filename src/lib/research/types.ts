import type { PhenomenonFit } from "@/lib/research/phenomenon";

export type RubricCategory =
  | "evaluation_design"
  | "evaluator_effectiveness"
  | "robustness"
  | "failure_attribution"
  | "measurement_protocol"
  | "uncertainty_management"
  | "statistical_validity";

export type RubricSource = {
  paper_id: string;
  section: string;
};

export type RubricQuestion = {
  id: string;
  version: string;
  category: RubricCategory;
  question: string;
  importance: string;
  applicable_intents: string[];
  evidence_requirements: string[];
  applicability_conditions: string[];
  sources: RubricSource[];
  status: "active" | "draft";
};

export type QueryProfile = {
  intent: string;
  target: string;
  evaluator: string;
  evaluation_objective: string;
  domain: string;
  domains: string[];
  task: string;
  requires_empirical_evidence: boolean;
  researchTarget?: string[];
  applicationType?: string[];
  phenomenon?: string[];
  independentVariables?: string[];
  dependentVariables?: string[];
  controlVariables?: string[];
  expectedEvidenceTypes?: string[];
  relatedPhenomena?: string[];
  excludedTargets?: string[];
  missingInformation?: string[];
};

export type CriterionApplicability = "required" | "supporting" | "not_applicable";

export type SelectedCriterion = {
  id: string;
  applicability: CriterionApplicability;
  reason: string;
  question: string;
  evidence_requirements: string[];
};

export type SearchQuery = {
  id: string;
  kind: "original" | "phenomenon" | "criterion" | "gap";
  /** Supporting searches wait until the central ones have found evidence. */
  stage?: "central" | "supporting";
  criterionId?: string;
  text: string;
  objective?: string;
};

export type EvidenceRecord = {
  criterionId: string;
  chunkId: string;
  citationKey: string;
  arxivId: string | null;
  paperVersion: string | null;
  sectionPath: string | null;
  pageStart: number | null;
  title: string;
  excerpt: string;
  score: number;
  matchedRequirements: string[];
  phenomenonFit?: PhenomenonFit;
};

export type MatrixStatus =
  | "supported"
  | "partial"
  | "missing"
  | "conflicting"
  | "not_applicable";

export type EvidenceScope = "general" | "adjacent" | "target-domain" | "none";

export type ContextFit = "direct" | "indirect" | "none";

export type MatrixRow = {
  criterionId: string;
  question: string;
  applicability: CriterionApplicability;
  status: MatrixStatus;
  evidence: EvidenceRecord[];
  notes: string;
  evidenceScope: EvidenceScope;
  contextFit: ContextFit;
  missingEvidence: string | null;
};

export type EvidenceMatrix = {
  rows: MatrixRow[];
  /** The passages the sufficiency check read, in the order it numbered them. */
  context?: { passageIds: string[]; passageChars: number[] };
};

export type RejectedClaim = {
  /** The rejected sentence as written, or empty when the problem is not one sentence. */
  claim: string;
  reason: string;
  passageIds: string[];
};

export type VerificationResult = {
  evidenceSufficient: boolean;
  contradictionsRepresented: boolean;
  limitationsCommunicated: boolean;
  unsupportedClaims: RejectedClaim[];
  rubricCoverage: string[];
  requiresRevision: boolean;
  notes: string;
};

export type PipelineId = "A" | "B" | "C" | "D" | "E" | "F" | "G";

export type ResearchBudgets = {
  maxRetrievalRounds: number;
  maxSearchQueries: number;
  maxRevisions: number;
  latencyBudgetMs: number;
  tokenBudget: number;
  externalRetrievalBudgetMs: number;
};

export type AdaptiveRetrievalStats = {
  fallbackInvoked: boolean;
  cacheSearched: boolean;
  cacheHit: boolean;
  liveSearch: boolean;
  papersFetched: string[];
  gapsBeforeExternal: string[];
  gapsAfterExternal: string[];
  externalMs: number;
};
