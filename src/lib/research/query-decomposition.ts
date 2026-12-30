import type { QueryProfile } from "@/lib/research/types";

export type QueryDecomposition = Pick<
  QueryProfile,
  | "researchTarget"
  | "applicationType"
  | "phenomenon"
  | "independentVariables"
  | "dependentVariables"
  | "controlVariables"
  | "expectedEvidenceTypes"
  | "relatedPhenomena"
  | "excludedTargets"
  | "missingInformation"
>;

function pushUnique(list: string[], value: string) {
  if (!list.includes(value)) list.push(value);
}

export function decomposeQuery(query: string): QueryDecomposition {
  const q = query.toLowerCase();
  const researchTarget: string[] = [];
  const applicationType: string[] = [];
  const phenomenon: string[] = [];
  const independentVariables: string[] = [];
  const dependentVariables: string[] = [];
  const controlVariables: string[] = [];
  const expectedEvidenceTypes: string[] = [];
  const relatedPhenomena: string[] = [];
  const excludedTargets: string[] = [];
  const missingInformation: string[] = [];

  const embedding = /\bembedding models?\b/.test(q);
  const judge = /\b(llm judges?|llm evaluators?|llm-as-a-judge)\b/.test(q);
  const geval = /\bg-eval\b/.test(q);
  const longContext = /\blong[- ]context\b/.test(q);
  const rag = /\brag\b/.test(q);

  if (embedding) {
    pushUnique(researchTarget, "embedding model");
    pushUnique(applicationType, "embedding model");
    pushUnique(excludedTargets, "LLM judge verdict sensitivity");
  }
  if (judge) {
    pushUnique(researchTarget, "LLM judge");
    pushUnique(applicationType, "LLM judge");
  }
  if (geval) pushUnique(researchTarget, "G-Eval");
  if (longContext) pushUnique(researchTarget, "long-context language model");
  if (rag) {
    pushUnique(applicationType, "RAG");
    if (/\brag application\b/.test(q)) pushUnique(researchTarget, "RAG application");
    else if (/\brag answer\b/.test(q)) pushUnique(researchTarget, "RAG answer");
  }

  const formatting = /\b(formatting|format|json versus markdown|markdown)\b/.test(q);
  if (formatting && embedding) {
    pushUnique(phenomenon, "instruction formatting sensitivity");
    pushUnique(independentVariables, "instruction formatting");
    pushUnique(dependentVariables, "embedding model performance");
    pushUnique(expectedEvidenceTypes, "controlled_experiment");
  } else if (/\bjson\b/.test(q) && /\bmarkdown\b/.test(q)) {
    pushUnique(phenomenon, "structural prompt formatting sensitivity");
    pushUnique(independentVariables, "JSON versus Markdown formatting");
    pushUnique(dependentVariables, "judge scores");
    if (/\b remain identical\b|\bevaluation instructions\b/.test(q)) {
      pushUnique(controlVariables, "evaluation instructions");
    }
    pushUnique(expectedEvidenceTypes, "controlled_formatting_experiment");
    pushUnique(excludedTargets, "prompt semantic changes");
    pushUnique(excludedTargets, "response order changes");
  } else if (formatting && (judge || /\bprompt\b/.test(q))) {
    pushUnique(phenomenon, "prompt formatting sensitivity");
    pushUnique(independentVariables, "judge prompt formatting");
    pushUnique(dependentVariables, "judge verdict");
    pushUnique(dependentVariables, "evaluation score");
    pushUnique(expectedEvidenceTypes, "controlled_experiment");
    pushUnique(expectedEvidenceTypes, "empirical_sensitivity_study");
    pushUnique(relatedPhenomena, "prompt rephrasing");
    pushUnique(relatedPhenomena, "position bias");
    pushUnique(excludedTargets, "embedding model sensitivity");
    pushUnique(excludedTargets, "general LLM task performance");
  }

  if (/\b(repeated judgments?|repeatability|how consistent)\b/.test(q)) {
    pushUnique(phenomenon, "repeatability");
    pushUnique(independentVariables, "repeated evaluation runs");
    pushUnique(dependentVariables, "judgment consistency");
    pushUnique(dependentVariables, "score variance");
    pushUnique(expectedEvidenceTypes, "repeatability_experiment");
  }

  if (/\b(swap(?:ping)?|order of two answers|answer order|response order)\b/.test(q)) {
    pushUnique(phenomenon, "position bias");
    pushUnique(independentVariables, "candidate response order");
    pushUnique(dependentVariables, "judge verdict");
    pushUnique(expectedEvidenceTypes, "controlled_order_swap_experiment");
  }

  if (longContext && /\bposition\b/.test(q)) {
    pushUnique(phenomenon, "context position sensitivity");
    pushUnique(independentVariables, "position of relevant evidence");
    pushUnique(dependentVariables, "evidence utilization");
    pushUnique(expectedEvidenceTypes, "controlled_experiment");
    pushUnique(excludedTargets, "LLM judge position bias");
  }

  if (/\b(metric|metrics)\b/.test(q)) {
    pushUnique(phenomenon, "evaluation metric suitability");
    pushUnique(expectedEvidenceTypes, "evaluation_methodology");
    if (/\b(aerospace|healthcare|domain)\b/.test(q)) {
      pushUnique(expectedEvidenceTypes, "domain_specific_benchmark");
    }
  }

  if (/\btransfer/.test(q)) {
    pushUnique(phenomenon, "cross-domain transferability");
    pushUnique(independentVariables, "application domain");
    pushUnique(dependentVariables, "evaluator performance");
    pushUnique(expectedEvidenceTypes, "cross_domain_validation");
  }

  if (/\bwhat evidence\b|\bevidence (?:supports|demonstrates)\b/.test(q)) {
    pushUnique(expectedEvidenceTypes, "empirical_validation");
    if (geval) pushUnique(phenomenon, "evaluation validity");
    if (geval) pushUnique(expectedEvidenceTypes, "comparative_experiment");
  }

  if (/^what is\b/.test(q.trim()) && geval) {
    pushUnique(expectedEvidenceTypes, "foundational_paper");
  }

  if (/\b(refuse to trust|ask a human|escalate|human instead)\b/.test(q)) {
    pushUnique(phenomenon, "selective evaluation");
    pushUnique(phenomenon, "human escalation");
    pushUnique(expectedEvidenceTypes, "confidence_calibration_study");
    pushUnique(expectedEvidenceTypes, "human_escalation_protocol");
  }

  if (
    /\b(evals?|evaluations?)\b/.test(q) &&
    /\b(aerospace|healthcare)\b/.test(q) &&
    !/\b(application|system|rag|model|judge|metric|metrics)\b/.test(q)
  ) {
    pushUnique(missingInformation, "evaluation_target");
  }

  return {
    researchTarget,
    applicationType,
    phenomenon,
    independentVariables,
    dependentVariables,
    controlVariables,
    expectedEvidenceTypes,
    relatedPhenomena,
    excludedTargets,
    missingInformation,
  };
}

export function decompositionSearchTerms(profile: QueryProfile): string[] {
  return [
    ...(profile.researchTarget ?? []),
    ...(profile.phenomenon ?? []),
    ...(profile.independentVariables ?? []),
    ...(profile.expectedEvidenceTypes ?? []),
  ].filter(Boolean);
}
