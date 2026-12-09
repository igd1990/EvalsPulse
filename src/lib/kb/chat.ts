import {
  createOpenAIClient,
  getLlmConfig,
} from "@/lib/llm/openai";
import { retrieveEvidence, type EvidenceHit } from "@/lib/kb/retrieve";

export type ChatCitation = {
  key: string;
  title: string;
  arxivId: string | null;
  url: string;
  sectionPath: string | null;
  chunkIndex: number;
  score: number;
  excerpt: string;
};

export type ChatAnswer = {
  answer: string;
  citations: ChatCitation[];
  evidenceCount: number;
  mode: "grounded" | "insufficient_evidence" | "retrieval_only";
  model: string | null;
};

function toCitations(hits: EvidenceHit[]): ChatCitation[] {
  return hits.map((h) => ({
    key: h.citationKey,
    title: h.title,
    arxivId: h.arxivId,
    url: h.primaryUrl,
    sectionPath: h.sectionPath,
    chunkIndex: h.chunkIndex,
    score: h.score,
    excerpt: h.text.slice(0, 320) + (h.text.length > 320 ? "…" : ""),
  }));
}

function formatEvidenceBlock(hits: EvidenceHit[]): string {
  return hits
    .map(
      (h, i) =>
        `[${i + 1}] (${h.citationKey}) ${h.title}\n${h.text.slice(0, 2200)}`,
    )
    .join("\n\n");
}

export async function answerWithKb(
  question: string,
  options: { limit?: number } = {},
): Promise<ChatAnswer> {
  const q = question.trim();
  if (!q) {
    return {
      answer: "Ask a question about AI evaluation research in the seed corpus.",
      citations: [],
      evidenceCount: 0,
      mode: "insufficient_evidence",
      model: null,
    };
  }

  const hits = await retrieveEvidence(q, { limit: options.limit ?? 8 });
  const citations = toCitations(hits);

  if (hits.length === 0) {
    return {
      answer:
        "Insufficient evidence in the EvalsPulse knowledge base for this question. Try a more specific eval/benchmark topic, or seed the corpus (`npm run kb:seed`).",
      citations: [],
      evidenceCount: 0,
      mode: "insufficient_evidence",
      model: null,
    };
  }

  const config = getLlmConfig();
  if (!config) {
    const bullets = hits
      .slice(0, 4)
      .map((h, i) => `(${i + 1}) ${h.title}: ${h.text.slice(0, 220)}…`)
      .join("\n");
    return {
      answer: `Retrieved evidence (Next.js server does not see OPENAI_API_KEY — showing sources only).\nFix: put the key in the project-root .env (not .env.example), stop the server fully, then run npm run dev again from D:\\EvalsPulse.\n\n${bullets}`,
      citations,
      evidenceCount: hits.length,
      mode: "retrieval_only",
      model: null,
    };
  }

  const client = createOpenAIClient(config);
  const evidence = formatEvidenceBlock(hits);
  const completion = await client.chat.completions.create({
    model: config.model,
    temperature: 0.1,
    messages: [
      {
        role: "system",
        content: [
          "You are EvalsPulse Chat for AI evaluation research.",
          "Use ONLY the provided evidence snippets.",
          "If the question names a paper (e.g. Ragas) and evidence from that paper is present, prefer those snippets and answer from them.",
          "When evidence contains the requested facts (metrics, formulas, definitions), answer fully with [n] citations.",
          "Only say you lack sufficient evidence if NONE of the snippets address the question.",
          "Do not invent metrics or formulas that are not in the evidence.",
          "Be concise and technical.",
        ].join(" "),
      },
      {
        role: "user",
        content: `Question: ${q}\n\nEvidence:\n${evidence}\n\nWrite a grounded answer with [n] citations.`,
      },
    ],
  });

  const answer =
    completion.choices[0]?.message?.content?.trim() ||
    "No answer generated from evidence.";

  return {
    answer,
    citations,
    evidenceCount: hits.length,
    mode: "grounded",
    model: config.model,
  };
}
