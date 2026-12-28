import type { QueryProfile } from "@/lib/research/types";

const APPLICATION_HINT =
  /\b(application|system|software|model|judge|evaluator|metric|metrics|rag|chatbot|assistant|copilot|agent|framework|benchmark)\b/i;
const NAMED_EVALUATOR =
  /\b(GPT-4o?|GPT-3\.5|Claude|Llama|Gemini|G-Eval|LLM[- ]as[- ]a[- ]judge)\b/i;
const STATED_OBJECTIVE =
  /\b(accuracy|safety|reliability|metric|metrics|consistent|consistency|transfer|hallucinations?|agreement|repeated judgments?)\b/i;

export function needsClarification(query: string, profile: QueryProfile): boolean {
  const domains = profile.domains?.length ? profile.domains : profile.domain && profile.domain !== "general" ? [profile.domain] : [];
  const applicationDomains = domains.filter((domain) => domain !== "RAG");
  if (applicationDomains.length === 0) return false;
  // Decide from the question text. A model may invent an objective or evaluator
  // that the researcher never named.
  if (NAMED_EVALUATOR.test(query)) return false;
  if (APPLICATION_HINT.test(query)) return false;
  if (STATED_OBJECTIVE.test(query)) return false;
  return /\b(evals?|evaluations?|evaluate|evaluating)\b/i.test(query);
}

export function clarificationQuestion(query: string, profile: QueryProfile): string {
  const domains = (profile.domains?.length ? profile.domains : [profile.domain]).filter(
    (domain) => domain && domain !== "general",
  );
  const setting = domains.length ? domains.join(" and ") : "this setting";
  return [
    `I need a clearer evaluation target before searching for "${query.trim()}".`,
    `What ${setting} system, output, or application should be evaluated, and what should the evaluation decide?`,
    "For example, name the system and whether the evaluation is about accuracy, safety, reliability, or another objective.",
  ].join(" ");
}

export function isClarificationAnswer(content: string): boolean {
  return content.startsWith("I need a clearer evaluation target before searching");
}
