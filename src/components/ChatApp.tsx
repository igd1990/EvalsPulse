"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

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

type ChatTurnView = {
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  mode?: string;
  model?: string | null;
  evidenceCount?: number;
  traceId?: string | null;
  retrievalMode?: string;
};

type Props = {
  initialDocCount?: number;
  initialChunkCount?: number;
  initialEmbeddedCount?: number;
  betaRequired?: boolean;
};

const SESSION_KEY = "evalspulse.chat.session";

export function ChatApp({
  initialDocCount = 0,
  initialChunkCount = 0,
  initialEmbeddedCount = 0,
  betaRequired = false,
}: Props) {
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurnView[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [fullTextOnly, setFullTextOnly] = useState(false);
  const [yearFrom, setYearFrom] = useState("");
  const [paperFilter, setPaperFilter] = useState("");
  const [betaCode, setBetaCode] = useState("");
  const [unlocked, setUnlocked] = useState(!betaRequired);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(SESSION_KEY);
    if (saved) setSessionId(saved);
  }, []);

  const lastAssistant = useMemo(
    () => [...turns].reverse().find((t) => t.role === "assistant") ?? null,
    [turns],
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || pending) return;
    setPending(true);
    setError(null);
    setFeedbackNote(null);
    setTurns((prev) => [...prev, { role: "user", content: q }]);
    setQuestion("");
    try {
      const arxivIds = paperFilter
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          sessionId,
          betaCode: betaRequired ? betaCode : undefined,
          filters: {
            fullTextOnly,
            arxivIds: arxivIds.length ? arxivIds : undefined,
            yearFrom: yearFrom ? Number(yearFrom) : undefined,
          },
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        setUnlocked(false);
        throw new Error(data.error ?? "Invite code required");
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Chat request failed");
      }
      if (data.sessionId) {
        setSessionId(data.sessionId);
        window.localStorage.setItem(SESSION_KEY, data.sessionId);
      }
      setUnlocked(true);
      setTurns((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.answer,
          citations: data.citations ?? [],
          mode: data.mode,
          model: data.model,
          evidenceCount: data.evidenceCount ?? 0,
          traceId: data.traceId,
          retrievalMode: data.retrievalMode,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  async function sendFeedback(helpful: boolean) {
    if (!sessionId || !lastAssistant) return;
    try {
      const res = await fetch("/api/chat/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          traceId: lastAssistant.traceId,
          helpful,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error ?? "Feedback failed");
      setFeedbackNote(helpful ? "Thanks — marked helpful." : "Thanks — marked not helpful.");
    } catch (err) {
      setFeedbackNote(err instanceof Error ? err.message : String(err));
    }
  }

  function resetThread() {
    setTurns([]);
    setSessionId(null);
    window.localStorage.removeItem(SESSION_KEY);
    setFeedbackNote(null);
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
          citations required. Follow-ups keep the session.
        </p>
        <p className="chat-meta">
          KB: {initialDocCount} docs · {initialChunkCount} chunks ·{" "}
          {initialEmbeddedCount} embedded
          {initialDocCount === 0 ? (
            <>
              {" "}
              — run <code>npm run kb:seed</code> locally first
            </>
          ) : null}
        </p>
      </header>

      {betaRequired && !unlocked ? (
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            setUnlocked(Boolean(betaCode.trim()));
          }}
        >
          <label className="chat-filter-label" htmlFor="beta-code">
            Private beta invite code
          </label>
          <input
            id="beta-code"
            className="chat-input chat-input-sm"
            value={betaCode}
            onChange={(e) => setBetaCode(e.target.value)}
            placeholder="Invite code"
          />
        </form>
      ) : null}

      <div className="chat-filters">
        <label className="chat-check">
          <input
            type="checkbox"
            checked={fullTextOnly}
            onChange={(e) => setFullTextOnly(e.target.checked)}
          />
          Full-text papers only
        </label>
        <label className="chat-filter-label">
          Year from
          <input
            className="chat-input chat-input-sm"
            inputMode="numeric"
            value={yearFrom}
            onChange={(e) => setYearFrom(e.target.value)}
            placeholder="2020"
          />
        </label>
        <label className="chat-filter-label">
          arXiv ids
          <input
            className="chat-input chat-input-sm"
            value={paperFilter}
            onChange={(e) => setPaperFilter(e.target.value)}
            placeholder="2309.15217"
          />
        </label>
      </div>

      <div className="chat-thread" aria-live="polite">
        {turns.map((turn, i) => (
          <article
            key={`${turn.role}-${i}`}
            className={turn.role === "user" ? "chat-turn chat-turn-user" : "chat-turn"}
          >
            <p className="chat-role">{turn.role === "user" ? "You" : "EvalsPulse"}</p>
            {turn.role === "assistant" ? (
              <p className="chat-mode">
                mode: <code>{turn.mode}</code>
                {turn.retrievalMode ? (
                  <>
                    {" "}
                    · retrieve: <code>{turn.retrievalMode}</code>
                  </>
                ) : null}
                {turn.model ? (
                  <>
                    {" "}
                    · model: <code>{turn.model}</code>
                  </>
                ) : null}{" "}
                · evidence: {turn.evidenceCount ?? 0}
              </p>
            ) : null}
            <div className="chat-answer">{turn.content}</div>
            {turn.citations && turn.citations.length > 0 ? (
              <div className="chat-citations">
                <h2 className="chat-citations-title">Citations</h2>
                <ol>
                  {turn.citations.map((c) => (
                    <li key={c.key}>
                      <a href={c.url} target="_blank" rel="noreferrer">
                        {c.title}
                      </a>
                      <span className="chat-cite-meta">
                        {c.arxivId ? ` arXiv:${c.arxivId}` : ""} ·{" "}
                        {c.sectionPath ?? "chunk"} #{c.chunkIndex} · score {c.score}
                      </span>
                      <p className="chat-excerpt">{c.excerpt}</p>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </article>
        ))}
      </div>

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
            {pending ? "Retrieving…" : turns.length ? "Follow up" : "Ask"}
          </button>
          <button type="button" className="btn-ghost" onClick={resetThread}>
            New thread
          </button>
          <a className="btn-ghost" href="/">
            Back to feed
          </a>
        </div>
      </form>

      {error ? <p className="error-banner">{error}</p> : null}

      {lastAssistant && lastAssistant.mode !== "insufficient_evidence" ? (
        <div className="chat-feedback">
          <span>Was this answer useful?</span>
          <button type="button" className="btn-ghost" onClick={() => void sendFeedback(true)}>
            Helpful
          </button>
          <button type="button" className="btn-ghost" onClick={() => void sendFeedback(false)}>
            Not helpful
          </button>
          {feedbackNote ? <span className="chat-meta">{feedbackNote}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
