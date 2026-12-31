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

type Criterion = {
  id: string;
  applicability: string;
  reason: string;
  question: string;
};

type MatrixRow = {
  criterionId: string;
  question: string;
  applicability: string;
  status: string;
  notes: string;
};

type ChatTurnView = {
  role: "user" | "assistant";
  content: string;
  summary?: string;
  citations?: Citation[];
  mode?: string;
  model?: string | null;
  evidenceCount?: number;
  traceId?: string | null;
  retrievalMode?: string;
  pipeline?: string;
  selectedCriteria?: Criterion[];
  evidenceMatrix?: { rows?: MatrixRow[] };
  verification?: { requiresRevision?: boolean; notes?: string; unsupportedClaims?: Array<{ claim: string; reason: string; passageIds: string[] }> };
  gaps?: string[];
  secondaryGaps?: string[];
};

function citationHref(citation: Citation | undefined, anchorId: string): string | null {
  if (citation?.url) return citation.url;
  if (citation?.arxivId) return `https://arxiv.org/abs/${citation.arxivId}`;
  return citation ? `#${anchorId}` : null;
}

function CitedAnswer({
  text,
  citations,
  turnIndex,
}: {
  text: string;
  citations: Citation[];
  turnIndex: number;
}) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <div className="chat-answer">
      {parts.map((part, index) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) return <span key={index}>{part}</span>;
        const number = Number(match[1]);
        const citation = citations[number - 1];
        const href = citationHref(citation, `cite-${turnIndex}-${number}`);
        if (!href) return <span key={index}>{part}</span>;
        const external = href.startsWith("http");
        return (
          <a
            key={index}
            className="chat-cite-link"
            href={href}
            title={citation ? `${citation.title}${citation.arxivId ? ` (arXiv:${citation.arxivId})` : ""}` : part}
            target={external ? "_blank" : undefined}
            rel={external ? "noreferrer" : undefined}
          >
            {part}
          </a>
        );
      })}
    </div>
  );
}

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
  const [missedConsideration, setMissedConsideration] = useState("");
  const [irrelevantMetric, setIrrelevantMetric] = useState("");
  const [evidenceSupport, setEvidenceSupport] = useState("");
  const [usableForDesign, setUsableForDesign] = useState("");
  const [wouldAnswerDifferently, setWouldAnswerDifferently] = useState("");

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
          summary: typeof data.summary === "string" ? data.summary : "",
          citations: data.citations ?? [],
          mode: data.mode,
          model: data.model,
          evidenceCount: data.evidenceCount ?? 0,
          traceId: data.traceId,
          retrievalMode: data.retrievalMode,
          pipeline: data.pipeline,
          selectedCriteria: data.selectedCriteria ?? [],
          evidenceMatrix: data.evidenceMatrix,
          verification: data.verification,
          gaps: (data.gaps ?? []).filter((id: string) => !(data.secondaryGaps ?? []).includes(id)),
          secondaryGaps: data.secondaryGaps ?? [],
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
          missedConsideration,
          irrelevantMetric,
          evidenceSupport,
          usableForDesign:
            usableForDesign === "" ? undefined : usableForDesign === "yes",
          wouldAnswerDifferently,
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
        <h1 className="headline">Ask the evaluation literature.</h1>
        <p className="lede">
          Rubric-guided answers from a curated judge and evaluation corpus.
          The selected criteria decide what to search for, then the answer
          cites sources and discloses gaps.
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
            placeholder="2310.07641"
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
                {turn.pipeline ? (
                  <>
                    {" "}
                    · pipeline: <code>{turn.pipeline}</code>
                  </>
                ) : null}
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
            {turn.role === "assistant" && turn.summary?.trim() ? (
              <div className="chat-summary">
                <p className="chat-summary-label">Summary</p>
                <p className="chat-summary-text">{turn.summary.trim()}</p>
              </div>
            ) : null}
            {turn.role === "assistant" ? (
              <CitedAnswer
                text={turn.content}
                citations={turn.citations ?? []}
                turnIndex={i}
              />
            ) : (
              <div className="chat-answer">{turn.content}</div>
            )}
            {turn.selectedCriteria && turn.selectedCriteria.length > 0 ? (
              <div className="chat-research">
                <h2 className="chat-citations-title">Selected rubrics</h2>
                <ul>
                  {turn.selectedCriteria
                    .filter((row) => row.applicability !== "not_applicable")
                    .map((row) => (
                      <li key={row.id}>
                        <strong>{row.id}</strong> · {row.applicability}: {row.question}
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}
            {turn.evidenceMatrix?.rows && turn.evidenceMatrix.rows.length > 0 ? (
              <div className="chat-research">
                <h2 className="chat-citations-title">Evidence matrix</h2>
                <ul>
                  {turn.evidenceMatrix.rows
                    .filter((row) => row.applicability !== "not_applicable")
                    .map((row) => (
                      <li key={row.criterionId}>
                        <strong>{row.criterionId}</strong> · {row.status}: {row.notes}
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}
            {turn.gaps && turn.gaps.length > 0 ? (
              <p className="chat-meta">Unresolved gaps: {turn.gaps.join(", ")}</p>
            ) : null}
            {turn.secondaryGaps && turn.secondaryGaps.length > 0 ? (
              <p className="chat-meta">Still open, separate from the main finding: {turn.secondaryGaps.join(", ")}</p>
            ) : null}
            {turn.evidenceMatrix?.rows?.some((row) => row.status === "conflicting") ? (
              <p className="chat-meta">
                Conflicting evidence:{" "}
                {turn.evidenceMatrix.rows
                  .filter((row) => row.status === "conflicting")
                  .map((row) => row.criterionId)
                  .join(", ")}
              </p>
            ) : null}
            {turn.verification?.notes ? (
              <p className="chat-meta">Verifier: {turn.verification.notes}</p>
            ) : null}
            {turn.citations && turn.citations.length > 0 ? (
              <div className="chat-citations">
                <h2 className="chat-citations-title">Citations</h2>
                <ol>
                  {turn.citations.map((c, citationIndex) => (
                    <li key={c.key} id={`cite-${i}-${citationIndex + 1}`}>
                      <a href={c.url || (c.arxivId ? `https://arxiv.org/abs/${c.arxivId}` : "#")} target="_blank" rel="noreferrer">
                        [{citationIndex + 1}] {c.title}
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
          placeholder="e.g. Is GPT-4 a reliable evaluator for detecting hallucinations in a RAG application?"
          disabled={pending}
        />
        <div className="cta-row">
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? "Researching…" : turns.length ? "Follow up" : "Ask"}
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

      {lastAssistant && lastAssistant.mode !== "insufficient_evidence" && lastAssistant.mode !== "needs_clarification" ? (
        <div className="chat-feedback">
          <span>Was this answer useful?</span>
          <button type="button" className="btn-ghost" onClick={() => void sendFeedback(true)}>
            Helpful
          </button>
          <button type="button" className="btn-ghost" onClick={() => void sendFeedback(false)}>
            Not helpful
          </button>
          <label className="chat-filter-label">
            Did EvalsPulse miss an important evaluation consideration?
            <input
              className="chat-input chat-input-sm"
              value={missedConsideration}
              onChange={(e) => setMissedConsideration(e.target.value)}
            />
          </label>
          <label className="chat-filter-label">
            Did it use an irrelevant metric or misinterpret a paper?
            <input
              className="chat-input chat-input-sm"
              value={irrelevantMetric}
              onChange={(e) => setIrrelevantMetric(e.target.value)}
            />
          </label>
          <label className="chat-filter-label">
            Did the evidence support its recommendation?
            <input
              className="chat-input chat-input-sm"
              value={evidenceSupport}
              onChange={(e) => setEvidenceSupport(e.target.value)}
            />
          </label>
          <label className="chat-filter-label">
            Would you use this recommendation to design a real evaluation?
            <select
              className="chat-input chat-input-sm"
              value={usableForDesign}
              onChange={(e) => setUsableForDesign(e.target.value)}
            >
              <option value="">Unspecified</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="chat-filter-label">
            What would you have answered differently?
            <input
              className="chat-input chat-input-sm"
              value={wouldAnswerDifferently}
              onChange={(e) => setWouldAnswerDifferently(e.target.value)}
            />
          </label>
          {feedbackNote ? <span className="chat-meta">{feedbackNote}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
