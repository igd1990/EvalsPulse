"use client";

import { useState, type FormEvent } from "react";

type Citation = {
  key: string;
  title: string;
  arxivId: string | null;
  url: string;
  sectionPath: string | null;
  chunkIndex: number;
  score: number;
  excerpt: string;
};

type ChatResult = {
  answer: string;
  citations: Citation[];
  evidenceCount: number;
  mode: string;
  model: string | null;
};

type Props = {
  initialDocCount?: number;
  initialChunkCount?: number;
};

export function ChatApp({
  initialDocCount = 0,
  initialChunkCount = 0,
}: Props) {
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ChatResult | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Chat request failed");
      }
      setResult({
        answer: data.answer,
        citations: data.citations ?? [],
        evidenceCount: data.evidenceCount ?? 0,
        mode: data.mode,
        model: data.model,
      });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="feed-shell chat-shell">
      <header className="hero">
        <p className="brand">
          <a href="/" className="brand-link">
            EvalsPulse
          </a>
        </p>
        <h1 className="headline">Chat the evaluation corpus.</h1>
        <p className="lede">
          Grounded answers from a curated arXiv seed set — retrieval first,
          citations required.
        </p>
        <p className="chat-meta">
          KB: {initialDocCount} docs · {initialChunkCount} chunks
          {initialDocCount === 0 ? (
            <>
              {" "}
              — run <code>npm run kb:seed</code> locally first
            </>
          ) : null}
        </p>
      </header>

      <form className="chat-form" onSubmit={(e) => void onSubmit(e)}>
        <label className="sr-only" htmlFor="chat-q">
          Question
        </label>
        <textarea
          id="chat-q"
          className="chat-input"
          rows={3}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. How does PaperQA2 gather evidence before answering?"
          disabled={pending}
        />
        <div className="cta-row">
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? "Retrieving…" : "Ask"}
          </button>
          <a className="btn-ghost" href="/">
            Back to feed
          </a>
        </div>
      </form>

      {error ? <p className="error-banner">{error}</p> : null}

      {result ? (
        <section className="chat-result" aria-live="polite">
          <div className="chat-mode">
            mode: <code>{result.mode}</code>
            {result.model ? (
              <>
                {" "}
                · model: <code>{result.model}</code>
              </>
            ) : null}
            {" "}
            · evidence: {result.evidenceCount}
          </div>
          <div className="chat-answer">{result.answer}</div>
          {result.citations.length > 0 ? (
            <div className="chat-citations">
              <h2 className="chat-citations-title">Citations</h2>
              <ol>
                {result.citations.map((c) => (
                  <li key={c.key}>
                    <a href={c.url} target="_blank" rel="noreferrer">
                      {c.title}
                    </a>
                    <span className="chat-cite-meta">
                      {c.arxivId ? ` arXiv:${c.arxivId}` : ""} ·{" "}
                      {c.sectionPath ?? "chunk"} #{c.chunkIndex} · score{" "}
                      {c.score}
                    </span>
                    <p className="chat-excerpt">{c.excerpt}</p>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
