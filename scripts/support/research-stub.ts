import type { ArxivCandidate } from "../../src/lib/kb/arxiv-search";

/** Answers arXiv and OpenAI requests in place of the network, so a check needs no key and costs nothing. */

export type CapturedCall = { stage: string; prompt: string; promptTokens: number; completionTokens: number };

export type StubOptions = {
  candidate: ArxivCandidate;
  html: string;
  reply: (stage: string, user: string) => string;
  /** Token count for a text. Without it, the stub reports no usage. */
  countTokens?: (text: string) => number;
};

function atomFeed(candidate: ArxivCandidate): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<feed><entry><id>http://arxiv.org/abs/${candidate.arxivId}${candidate.version ?? "v1"}</id><title>${escape(candidate.title)}</title><summary>${escape(candidate.abstract)}</summary><published>2024-08-23T00:00:00Z</published><author><name>A. Author</name></author></entry></feed>`;
}

function stageOf(system: string): string {
  if (system.startsWith("Extract a structured")) return "analysis";
  if (system.startsWith("Select evaluation rubric")) return "rubrics";
  if (system.startsWith("Judge whether")) return "sufficiency";
  if (system.startsWith("You are an independent verifier")) return "verification";
  if (system.startsWith("You are EvalsPulse")) return "synthesis";
  return "summary";
}

export function stubResearchNetwork(options: StubOptions) {
  const captured: CapturedCall[] = [];
  const pageFetches: string[] = [];
  const count = options.countTokens ?? (() => 0);
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("export.arxiv.org")) return new Response(atomFeed(options.candidate), { status: 200 });
    if (url.includes("arxiv.org/html/")) {
      pageFetches.push(url);
      return new Response(options.html, { status: 200 });
    }
    if (url.includes("/embeddings")) {
      const body = JSON.parse(String(init?.body)) as { input: string[]; encoding_format?: string };
      const vector = new Float32Array(8).fill(0.5);
      const embedding =
        body.encoding_format === "base64" ? Buffer.from(vector.buffer).toString("base64") : [...vector];
      return json({ object: "list", data: body.input.map((_, index) => ({ object: "embedding", index, embedding })) });
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const [system, user] = body.messages.map((message) => message.content);
      const stage = stageOf(system);
      const content = options.reply(stage, user);
      const promptTokens = count(system) + count(user);
      const completionTokens = count(content);
      captured.push({ stage, prompt: user, promptTokens, completionTokens });
      return json({
        id: "stub",
        object: "chat.completion",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      });
    }
    throw new Error(`Unexpected request to ${url}`);
  }) as typeof fetch;
  return { captured, pageFetches, restore: () => (globalThis.fetch = original) };
}

/** Knowledge base passages that share the question's words but never report the effect. */
export async function seedDistractors() {
  const { prisma } = await import("../../src/lib/db/prisma");
  const { hashEmbed, LOCAL_EMBED_MODEL } = await import("../../src/lib/kb/embed");
  const filler =
    "An LLM judge reads a prompt with the evaluation instructions. LLM judges give a judge verdict and an evaluation score. A superficial cue can lead to a misleading preference, so a controlled comparison is useful for LLM judges. The metric definition and the metric rationale describe the objective alignment of the evaluation. The prompt formatting of the judge follows the instructions.";
  for (let index = 0; index < 6; index++) {
    const doc = await prisma.researchDocument.create({
      data: {
        externalKey: `distractor:${index}`,
        title: `LLM judges and evaluation prompt practice, part ${index + 1}`,
        primaryUrl: `https://example.org/${index}`,
        sourceKind: "other",
        contentLevel: "full_text",
        ingestStatus: "chunked",
        tagsJson: JSON.stringify(["seed"]),
      },
    });
    for (let chunk = 0; chunk < 2; chunk++) {
      const text = `${filler} ${filler} Note ${index}-${chunk}.`;
      await prisma.documentChunk.create({
        data: {
          documentId: doc.id,
          chunkIndex: chunk,
          sectionPath: "Overview",
          text,
          contentHash: `${index}-${chunk}`,
          chunkerVersion: "test",
          embeddingJson: JSON.stringify(hashEmbed(text)),
          embeddingModel: LOCAL_EMBED_MODEL,
        },
      });
    }
  }
}
