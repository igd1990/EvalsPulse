import { retrieveEvidence, type EvidenceHit, type RetrievalMode, type RetrieveFilters } from "@/lib/kb/retrieve";
import { isEvalDomainQuestion } from "@/lib/kb/domain";
import {
  appendTurns,
  ensureSession,
  loadHistory,
  resolveFollowUp,
} from "@/lib/chat/session";
import { getLlmConfig } from "@/lib/llm/openai";
import { analyzeQuery } from "@/lib/research/query-analyzer";
import {
  clarificationQuestion,
  isClarificationAnswer,
  needsClarification,
} from "@/lib/research/clarification";
import {
  diffEvidenceIds,
  evidenceImproved,
  formatEvidenceGain,
  measureEvidence,
} from "@/lib/research/evidence-gain";
import { freezeCriteria, selectApplicableRubrics } from "@/lib/research/rubric-selector";
import { generateGapQueries, generateSearchQueries } from "@/lib/research/query-planner";
import { generateTaskRubrics } from "@/lib/research/generated-rubrics";
import type { EvidenceMatrix, SearchQuery } from "@/lib/research/types";
import { hybridSearch } from "@/lib/research/evidence-retriever";
import { classifyPassages, passageText, selectAnswerPassages } from "@/lib/research/answer-passages";
import { missingCentralFinding, secondaryGaps } from "@/lib/research/central-finding";
import { isFinding, missingStudyLimit, phenomenonFocus } from "@/lib/research/phenomenon";
import { extractEvidence, mergeAndDeduplicate } from "@/lib/research/evidence-extractor";
import { assessEvidence, initializeMatrix } from "@/lib/research/evidence-matrix";
import { applySufficiency } from "@/lib/research/evidence-sufficiency";
import { detectRequiredGaps } from "@/lib/research/gap-detector";
import { mergeHits, runAdaptiveRetrieval } from "@/lib/research/adaptive-retrieval";
import { flushPaperCache } from "@/lib/kb/paper-cache";
import { liveArxivEnabled } from "@/lib/research/budgets";
import type { AdaptiveRetrievalStats } from "@/lib/research/types";
import {
  baselineLlmAnswer,
  retrievalOnlyAnswer,
  synthesizeAnswer,
} from "@/lib/research/response-generator";
import { finalizeAnswer, qualifyAnswer, verifyResponse } from "@/lib/research/response-verifier";
import {
  applyVerification,
  escapedClaims,
  extractClaimRecords,
  finalizeClaims,
  markRevision,
  stripRejectedClaims,
} from "@/lib/research/claim-lifecycle";
import { budgetExhausted, createBudgetState, exhaustedLimit, getResearchBudgets } from "@/lib/research/budgets";
import { inPhase, QueryTracer } from "@/lib/research/tracer";
import type { PipelineId } from "@/lib/research/types";
import { extractClaims, citationCheck, type ChatCitation } from "@/lib/kb/citations";
import type { ChatAnswer } from "@/lib/kb/chat";
import { generateAnswerSummary } from "@/lib/research/answer-summary";

/** Records whether the sufficiency check, the writer and the verifier read the same passages. */
async function traceContextDiff(
  tracer: QueryTracer,
  sufficiency: EvidenceMatrix["context"],
  answerHits: EvidenceHit[],
) {
  const answer = {
    passageIds: answerHits.map((hit) => hit.chunkId),
    passageChars: answerHits.map((hit) => passageText(hit).length),
  };
  const checked = sufficiency ?? { passageIds: [], passageChars: [] };
  const onlySufficiency = checked.passageIds.filter((id) => !answer.passageIds.includes(id));
  const onlyAnswer = answer.passageIds.filter((id) => !checked.passageIds.includes(id));
  const shortened = answer.passageIds.filter((id, index) => {
    const at = checked.passageIds.indexOf(id);
    return at >= 0 && checked.passageChars[at] !== answer.passageChars[index];
  });
  const differences = onlySufficiency.length + onlyAnswer.length + shortened.length;
  await tracer.stage({
    stage: "evidence_context_diff",
    moduleName: "pipeline",
    inputSummary: "sufficiency, synthesis and verification",
    decision: differences ? `${differences} passages differ between stages` : "every stage read the same passages",
    output: { sufficiency: checked, synthesis: answer, verification: answer, onlySufficiency, onlyAnswer, shortened },
    latencyMs: 0,
  });
}

function toCitations(hits: EvidenceHit[]): ChatCitation[] {
  return hits.map((hit) => ({
    key: hit.citationKey,
    title: hit.title,
    arxivId: hit.arxivId,
    url: hit.primaryUrl,
    sectionPath: hit.sectionPath,
    chunkIndex: hit.chunkIndex,
    score: hit.score,
    excerpt: hit.text.slice(0, 320) + (hit.text.length > 320 ? "…" : ""),
  }));
}

function pipelineFlags(pipeline: PipelineId) {
  return {
    retrieve: pipeline !== "A",
    allRubrics: pipeline === "C",
    dynamicRubrics: pipeline === "D" || pipeline === "E" || pipeline === "F",
    criterionSearch: pipeline === "E" || pipeline === "F",
    gaps: pipeline === "F",
    generatedRubrics: pipeline === "G",
    baselineRag: pipeline === "B",
  };
}

export async function answerResearchQuery(
  question: string,
  options: {
    sessionId?: string | null;
    filters?: RetrieveFilters;
    retrievalMode?: RetrievalMode;
    persist?: boolean;
    pipeline?: PipelineId;
    liveArxiv?: boolean;
    deferCacheWrite?: boolean;
  } = {},
): Promise<ChatAnswer> {
  const q = question.trim();
  const persist = options.persist !== false;
  const pipeline = options.pipeline ?? "F";
  const flags = pipelineFlags(pipeline);
  const sessionId = persist
    ? await ensureSession(options.sessionId)
    : options.sessionId || "ephemeral";
  const history = persist ? await loadHistory(sessionId) : [];
  const lastAssistant = [...history].reverse().find((turn) => turn.role === "assistant");
  const answeringClarification = Boolean(lastAssistant && isClarificationAnswer(lastAssistant.content));
  const resolution = resolveFollowUp(q, history, { answeringClarification });
  const followUp = resolution.contextDependency;
  const retrievalQuery = resolution.rewrittenQuery;
  const retrievalMode = options.retrievalMode ?? "hybrid";
  const tracer = new QueryTracer(sessionId, persist);
  await tracer.start({
    question: q,
    retrievalQuery,
    rewrittenQuery: retrievalQuery,
    filters: options.filters,
    pipeline,
    retrievalMode,
  });

  const finish = async (result: ChatAnswer, extra?: Partial<ChatAnswer>) => {
    const merged: ChatAnswer = {
      ...result,
      ...extra,
      summary: extra?.summary ?? result.summary ?? "",
      sessionId,
      retrievalQuery,
      retrievalMode,
    };
    if (persist) {
      merged.traceId = await tracer.finish({
        mode: merged.mode,
        status: merged.mode === "insufficient_evidence" ? "refused" : merged.mode,
        model: merged.model,
        retrieveMs: merged.retrieveMs ?? 0,
        generateMs: merged.generateMs ?? 0,
        answer: merged.answer,
        evidence: merged.citations,
        profile: merged.profile,
        criteria: merged.selectedCriteria,
        matrix: merged.evidenceMatrix,
        verification: merged.verification,
        claims: merged.claims,
        gaps: merged.gaps,
      });
      await appendTurns(sessionId, [
        { role: "user", content: q },
        { role: "assistant", content: merged.answer },
      ]);
    }
    return merged;
  };

  const empty = async (answer: string): Promise<ChatAnswer> =>
    finish({
      answer,
      summary: "",
      citations: [],
      claims: [],
      evidenceCount: 0,
      mode: "insufficient_evidence",
      model: null,
      sessionId,
      traceId: tracer.id,
      retrievalQuery,
      retrievalMode,
      pipeline,
    });

  await tracer.stage({
    stage: "follow_up_resolution",
    moduleName: "session",
    inputSummary: q,
    decision: followUp
      ? `${resolution.kind}: rewrote to ${retrievalQuery}`
      : `${resolution.kind}: used original query`,
    output: resolution,
    latencyMs: 0,
  });

  if (!q) {
    return empty("Ask a question about AI evaluation research in the seed corpus.");
  }

  const domainOk = isEvalDomainQuestion(followUp ? retrievalQuery : q);
  await tracer.stage({
    stage: "domain_gate",
    moduleName: "domain",
    inputSummary: followUp ? retrievalQuery : q,
    decision: domainOk ? "in domain" : "refused as off-corpus",
    output: { domainOk },
    latencyMs: 0,
  });
  if (!domainOk) {
    return empty(
      "This corpus is AI evaluation research (judges, rubrics, metrics, protocols, hallucination detection). That question is outside the knowledge base.",
    );
  }

  const budgets = getResearchBudgets();
  const budget = createBudgetState();
  const tRetrieve = Date.now();

  if (pipeline === "A") {
    const generated = await baselineLlmAnswer({ query: retrievalQuery, tracer, budget });
    return finish({
      answer: generated.answer,
      summary: "",
      citations: [],
      claims: [],
      evidenceCount: 0,
      mode: generated.model ? "grounded" : "retrieval_only",
      model: generated.model,
      sessionId,
      traceId: tracer.id,
      retrievalQuery,
      retrievalMode,
      pipeline,
      retrieveMs: 0,
      generateMs: Date.now() - tRetrieve,
    });
  }

  if (flags.baselineRag) {
    const hits = await retrieveEvidence(retrievalQuery, {
      limit: 8,
      mode: retrievalMode,
      filters: options.filters,
    });
    await tracer.call({
      stage: "criterion_retrieval",
      kind: "retrieve",
      provider: "evalspulse-kb",
      model: retrievalMode,
      prompt: retrievalQuery,
      response: JSON.stringify(hits.map((hit) => hit.citationKey)),
      latencyMs: Date.now() - tRetrieve,
    });
    if (hits.length === 0) {
      return empty("Insufficient evidence in the EvalsPulse knowledge base for this question.");
    }
    const citations = toCitations(hits);
    if (!getLlmConfig()) {
      const answer = retrievalOnlyAnswer(hits, { rows: [] });
      return finish({
        answer,
        summary: "",
        citations,
        claims: extractClaims(answer, citations),
        evidenceCount: hits.length,
        mode: "retrieval_only",
        model: null,
        sessionId,
        traceId: tracer.id,
        retrievalQuery,
        retrievalMode,
        pipeline,
        retrieveMs: Date.now() - tRetrieve,
        generateMs: 0,
      });
    }
    const generated = await synthesizeAnswer({
      query: retrievalQuery,
      profile: {
        intent: "evaluation_design",
        target: "unspecified",
        evaluator: "unspecified",
        evaluation_objective: "unspecified",
        domain: "general",
        domains: [],
        task: "evaluation",
        requires_empirical_evidence: true,
      },
      selected: [],
      matrix: { rows: [] },
      hits,
      tracer,
      budget,
    });
    const summary = generated.model
      ? await generateAnswerSummary({
          question: retrievalQuery,
          answer: generated.answer,
          matrix: { rows: [] },
          hits,
          tracer,
          budget,
        })
      : "";
    return finish({
      answer: generated.answer,
      summary,
      citations,
      claims: extractClaims(generated.answer, citations),
      evidenceCount: hits.length,
      mode: "grounded",
      model: generated.model,
      sessionId,
      traceId: tracer.id,
      retrievalQuery,
      retrievalMode,
      pipeline,
      retrieveMs: Date.now() - tRetrieve,
      generateMs: Date.now() - tRetrieve,
    });
  }

  const profile = await inPhase(tracer, "query_analysis", () => analyzeQuery(retrievalQuery, { tracer, budget }));
  const clarify = needsClarification(retrievalQuery, profile);
  await tracer.stage({
    stage: "clarification",
    moduleName: "clarificationRouter",
    inputSummary: retrievalQuery,
    decision: clarify
      ? "The question names a setting but not the system or evaluation objective."
      : "The question is specific enough to search.",
    output: { clarify, domains: profile.domains, target: profile.target, objective: profile.evaluation_objective },
    latencyMs: 0,
  });
  if (clarify) {
    return finish({
      answer: clarificationQuestion(retrievalQuery, profile),
      summary: "",
      citations: [],
      claims: [],
      evidenceCount: 0,
      mode: "needs_clarification",
      model: null,
      sessionId,
      traceId: tracer.id,
      retrievalQuery,
      retrievalMode,
      pipeline,
      profile,
      retrieveMs: Date.now() - tRetrieve,
      generateMs: 0,
    });
  }
  const selected = await inPhase(tracer, "rubric_selection", () =>
    flags.generatedRubrics
      ? generateTaskRubrics(retrievalQuery, profile, { tracer, budget })
      : selectApplicableRubrics(profile, retrievalQuery, {
          ...(flags.allRubrics ? { mode: "all" as const } : {}),
          tracer,
          budget,
        }),
  );

  const frozen = freezeCriteria(selected);
  await tracer.stage({
    stage: "freeze_criteria",
    moduleName: "rubricSelector",
    inputSummary: profile.intent,
    decision: "froze selected criteria before generation",
    output: frozen.filter((row) => row.applicability !== "not_applicable"),
    latencyMs: 0,
  });

  const focus = phenomenonFocus(retrievalQuery, profile);
  let matrix = initializeMatrix(frozen);
  let evidence = [] as ReturnType<typeof extractEvidence>;
  let hits: EvidenceHit[] = [];
  const rounds = flags.gaps ? budgets.maxRetrievalRounds : 1;
  let searchQueries = generateSearchQueries(retrievalQuery, profile, frozen, {
    criterionSpecific: flags.criterionSearch || flags.generatedRubrics,
    tracer,
  });
  if (!flags.criterionSearch && !flags.generatedRubrics) {
    searchQueries = [{ id: "q-original", kind: "original", text: retrievalQuery }];
  }

  const supporting = searchQueries.filter((row) => row.stage === "supporting");
  const supportingRun: string[] = [];
  let supportingLimit: ReturnType<typeof exhaustedLimit> = null;
  searchQueries = searchQueries.filter((row) => row.stage !== "supporting");
  const search = (queries: SearchQuery[], phase: string) =>
    inPhase(tracer, phase, () =>
      hybridSearch(queries, { retrievalMode, filters: options.filters, tracer, budget, budgets }),
    );
  // Questions without a named effect have no fit to wait for, so their supporting searches run at once.
  const findingInHand = (found: EvidenceHit[]) => !focus || found.some((hit) => isFinding(hit.phenomenonFit));
  /** Costs searches but no tokens, and runs before the evidence check so that one check covers both. */
  const addSupporting = async (found: EvidenceHit[], reserve = 0): Promise<EvidenceHit[]> => {
    if (!supporting.length || !findingInHand(found)) return found;
    supportingLimit = exhaustedLimit(budget, budgets);
    if (supportingLimit) return found;
    const batch = supporting.slice(0, Math.max(0, budgets.maxSearchQueries - budget.queriesUsed - reserve));
    if (!batch.length) return found;
    const usedBefore = budget.queriesUsed;
    const added = await search(batch, "supporting_search");
    supportingRun.push(...supporting.splice(0, budget.queriesUsed - usedBefore).map((row) => row.id));
    supportingLimit = exhaustedLimit(budget, budgets);
    return classifyPassages(mergeHits(found, added), focus, tracer);
  };

  let priorGain = measureEvidence(matrix, hits, retrievalQuery);
  for (let round = 0; round < rounds; round++) {
    if (budgetExhausted(budget, budgets)) break;
    const remaining = budgets.maxSearchQueries - budget.queriesUsed;
    const reserve = flags.gaps && round === 0 ? Math.min(4, Math.max(0, remaining - 1)) : 0;
    searchQueries = searchQueries.slice(0, Math.max(0, remaining - reserve));
    if (searchQueries.length === 0) break;
    const beforeIds = hits.map((hit) => hit.chunkId);
    const beforeStatus = matrix.rows.map((row) => `${row.criterionId}:${row.status}`);
    const found = await search(searchQueries, "central_search");
    hits = await addSupporting(await classifyPassages(mergeHits(hits, found), focus, tracer), reserve);
    const extracted = extractEvidence(hits, frozen, tracer);
    evidence = mergeAndDeduplicate(evidence, extracted);
    matrix = assessEvidence(frozen, evidence, tracer, profile.domain);
    const relevance = matrix;
    matrix = await inPhase(tracer, "evidence_check", () =>
      applySufficiency({
        query: retrievalQuery,
        profile,
        selected: frozen,
        matrix: relevance,
        hits,
        tracer,
        budget,
      }),
    );
    const nextGain = measureEvidence(matrix, hits, retrievalQuery);
    const improved = evidenceImproved(priorGain, nextGain);
    await tracer.stage({
      stage: "evidence_diff",
      moduleName: "evidenceGain",
      inputSummary: `local round ${round + 1}`,
      decision: formatEvidenceGain(priorGain, nextGain),
      output: {
        ...diffEvidenceIds(beforeIds, hits.map((hit) => hit.chunkId)),
        sufficiencyIds: matrix.context?.passageIds ?? [],
        contextSize: hits.length,
        previousStatus: beforeStatus,
        nextStatus: matrix.rows.map((row) => `${row.criterionId}:${row.status}`),
        before: priorGain,
        after: nextGain,
        improved,
        reason: improved ? "Evidence gain improved after this round." : "This round added no supported, partial, phenomenon, or paper gain.",
      },
      latencyMs: 0,
    });
    const gaps = flags.gaps ? detectRequiredGaps(frozen, matrix, tracer) : [];
    if (!flags.gaps || gaps.length === 0 || (round > 0 && !improved)) break;
    priorGain = nextGain;
    searchQueries = generateGapQueries(gaps, retrievalQuery, profile);
  }

  let adaptive: AdaptiveRetrievalStats | undefined;
  if (flags.gaps) {
    const expanded = await runAdaptiveRetrieval({
      query: retrievalQuery,
      profile,
      selected: frozen,
      hits,
      evidence,
      matrix,
      liveArxiv: options.liveArxiv ?? liveArxivEnabled(),
      addSupporting,
      deadlineMs: budgets.externalRetrievalBudgetMs,
      tracer,
      budget,
    });
    hits = expanded.hits;
    evidence = expanded.evidence;
    matrix = expanded.matrix;
    if (expanded.stats.fallbackInvoked) adaptive = expanded.stats;
  }

  if (supportingRun.length || supporting.length) {
    const stopped = !findingInHand(hits)
      ? "no direct or broader evidence was found"
      : supportingLimit
        ? `the ${supportingLimit} budget was used up`
        : "the rest of the search budget was kept for required gaps";
    await tracer.stage({
      stage: "supporting_search",
      moduleName: "pipeline",
      inputSummary: `${supportingRun.length + supporting.length} supporting searches planned`,
      decision: supporting.length
        ? `${supportingRun.length} ran, ${supporting.length} did not: ${stopped}`
        : `all ${supportingRun.length} ran`,
      output: {
        ran: supportingRun,
        notRun: supporting.map((row) => row.id),
        queriesUsed: budget.queriesUsed,
        maxSearchQueries: budgets.maxSearchQueries,
        tokensUsed: budget.tokensUsed,
        tokenBudget: budgets.tokenBudget,
      },
      latencyMs: 0,
    });
  }

  const retrieveMs = Date.now() - tRetrieve;
  if (options.deferCacheWrite !== true) {
    const written = await inPhase(tracer, "save_papers", () => flushPaperCache());
    if (written > 0) {
      await tracer.stage({
        stage: "cache_write",
        moduleName: "paperCache",
        inputSummary: `${written} papers`,
        decision: `cached ${written} papers`,
        output: { written },
        latencyMs: 0,
      });
    }
  }
  if (hits.length === 0) {
    return empty(
      "Insufficient evidence in the EvalsPulse knowledge base for this question. Seed the research corpus with `npm run kb:seed`.",
    );
  }

  const hitById = new Map(hits.map((hit) => [hit.chunkId, hit]));
  const answerHits = matrix.context
    ? matrix.context.passageIds.flatMap((id) => hitById.get(id) ?? [])
    : selectAnswerPassages(hits, matrix);
  const fits = answerHits.map((hit) => hit.phenomenonFit);
  const studyLimit = missingStudyLimit("", focus, fits);
  const citations = toCitations(answerHits);
  await tracer.stage({
    stage: "llm_context",
    moduleName: "pipeline",
    inputSummary: "generator and verifier",
    decision: `${answerHits.length} passages selected for answering`,
    output: {
      evidenceIds: answerHits.map((hit) => hit.chunkId),
      excerptChars: answerHits.map((hit) => passageText(hit).length),
      truncated: hits.length > answerHits.length || answerHits.some((hit) => hit.text.length > passageText(hit).length),
      sufficiencyIds: matrix.context?.passageIds ?? [],
    },
    latencyMs: 0,
  });
  const tGen = Date.now();
  const secondary = secondaryGaps(matrix, focus, answerHits);
  let generated = getLlmConfig()
    ? await inPhase(tracer, "write_answer", () =>
        synthesizeAnswer({
          query: retrievalQuery,
          profile,
          selected: frozen,
          matrix,
          hits: answerHits,
          studyLimit,
          tracer,
          budget,
        }),
      )
    : { answer: retrievalOnlyAnswer(answerHits, matrix, secondary), model: null };

  let claims = extractClaimRecords(generated.answer, citations);
  await tracer.stage({
    stage: "claim_extract",
    moduleName: "claimLifecycle",
    inputSummary: `${claims.length} claims`,
    decision: `${claims.length} claims extracted`,
    output: claims,
    latencyMs: 0,
  });
  const verify = (answer: string) =>
    inPhase(tracer, "verify", () =>
      verifyResponse({ answer, selected: frozen, matrix, hits: answerHits, tracer, budget }),
    );
  let verification = await verify(generated.answer);
  await traceContextDiff(tracer, matrix.context, answerHits);
  claims = applyVerification(claims, verification);
  await tracer.stage({
    stage: "claim_verify",
    moduleName: "claimLifecycle",
    inputSummary: `${claims.length} claims`,
    decision: `${claims.filter((claim) => claim.verification.verdict === "unsupported").length} unsupported`,
    output: { rejected: verification.unsupportedClaims, claims },
    latencyMs: 0,
  });

  if (
    verification.requiresRevision &&
    getLlmConfig() &&
    budget.revisionsUsed < budgets.maxRevisions
  ) {
    budget.revisionsUsed += 1;
    const priorClaims = claims;
    const revisionNotes = [
      verification.notes,
      ...verification.unsupportedClaims.map((item) => (item.claim ? `Remove "${item.claim}": ${item.reason}` : item.reason)),
    ].join("\n");
    generated = await inPhase(tracer, "revise_answer", () =>
      synthesizeAnswer({
        query: retrievalQuery,
        profile,
        selected: frozen,
        matrix,
        hits: answerHits,
        tracer,
        budget,
        studyLimit,
        revisionNotes,
      }),
    );
    claims = markRevision(priorClaims, generated.answer);
    verification = await verify(generated.answer);
    claims = applyVerification(extractClaimRecords(generated.answer, citations), verification);
    await tracer.stage({
      stage: "claim_reverify",
      moduleName: "claimLifecycle",
      inputSummary: `${claims.length} claims`,
      decision: `${claims.filter((claim) => claim.verification.verdict === "unsupported").length} unsupported after revision`,
      output: { rejected: verification.unsupportedClaims, claims },
      latencyMs: 0,
    });
  }

  const gateFailed = Boolean(generated.model) && verification.requiresRevision;
  let answer = gateFailed
    ? qualifyAnswer(generated.answer, matrix, verification, answerHits, secondary)
    : finalizeAnswer(generated.answer, matrix, verification, secondary);
  claims = finalizeClaims(claims, answer);
  const escaped = generated.model ? escapedClaims(claims) : [];
  if (escaped.length) {
    answer = stripRejectedClaims(answer, claims);
    claims = finalizeClaims(claims, answer);
  }
  // The keyless reply only lists sources, so it always leads with the finding.
  const mainFinding = missingCentralFinding(generated.model ? answer : "", focus, answerHits, verification.unsupportedClaims);
  if (mainFinding) answer = `${mainFinding}\n\n${answer}`;
  const unstatedLimit = missingStudyLimit(answer, focus, fits);
  if (unstatedLimit) answer = `${answer}\n\n${unstatedLimit}`;
  await tracer.stage({
    stage: "claim_lifecycle",
    moduleName: "claimLifecycle",
    inputSummary: `${claims.length} claims`,
    decision: escaped.length
      ? `${escaped.length} unsupported claims were removed after finalization`
      : "No unsupported claim remained in the final answer",
    output: { claims, escaped: escaped.map((claim) => claim.claim_id) },
    latencyMs: 0,
  });
  await tracer.stage({
    stage: "verification_gate",
    moduleName: "pipeline",
    inputSummary: verification.requiresRevision ? "verification still requested changes" : "verification accepted",
    decision: gateFailed || escaped.length
      ? "Returned supported claims and unresolved gaps."
      : "Returned the verified answer.",
    output: { gateFailed: gateFailed || escaped.length > 0, unsupportedClaims: verification.unsupportedClaims },
    latencyMs: 0,
  });
  await tracer.stage({
    stage: "citation_finalization",
    moduleName: "pipeline",
    inputSummary: `${citations.length} citations`,
    decision: citationCheck(answer, citations).ok ? "citation indexes valid" : "citation index issue",
    output: { verification },
    latencyMs: 0,
  });

  const gaps = matrix.rows
    .filter((row) => row.applicability === "required" && row.status !== "supported")
    .map((row) => row.criterionId);

  const summary =
    generated.model && answerHits.length > 0
      ? await inPhase(tracer, "summarize", () =>
          generateAnswerSummary({ question: retrievalQuery, answer, matrix, hits: answerHits, tracer, budget }),
        )
      : "";

  return finish({
    answer,
    summary,
    citations,
    claims: extractClaims(answer, citations),
    evidenceCount: hits.length,
    mode: gateFailed || escaped.length ? "qualified" : generated.model ? "grounded" : "retrieval_only",
    model: generated.model,
    sessionId,
    traceId: tracer.id,
    retrievalQuery,
    retrievalMode,
    pipeline,
    profile,
    selectedCriteria: frozen,
    evidenceMatrix: matrix,
    verification,
    gaps,
    secondaryGaps: secondary,
    retrieveMs,
    generateMs: Date.now() - tGen,
    adaptiveRetrieval: adaptive,
  });
}
