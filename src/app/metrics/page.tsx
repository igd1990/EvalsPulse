import { computeResearchMetrics } from "@/lib/research/metrics";

export const dynamic = "force-dynamic";

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export default async function MetricsPage() {
  let error: string | null = null;
  let metrics: Awaited<ReturnType<typeof computeResearchMetrics>> | null = null;
  try {
    metrics = await computeResearchMetrics();
  } catch (err) {
    error = err instanceof Error ? err.message : "Metrics unavailable";
  }

  const rows = metrics
    ? [
        ["Traces", String(metrics.traces)],
        ["Context contamination", pct(metrics.contextContaminationRate)],
        ["Rubric contradiction", pct(metrics.rubricContradictionRate)],
        ["Evidence displacement", pct(metrics.evidenceDisplacementRate)],
        ["Sufficiency regression", pct(metrics.sufficiencyRegressionRate)],
        ["Verification recovery", pct(metrics.verificationRecoveryRate)],
        ["Unsupported claim escape", pct(metrics.unsupportedClaimEscapeRate)],
        [
          "Cost per verified answer",
          metrics.costPerVerifiedAnswer == null ? "n/a" : `$${metrics.costPerVerifiedAnswer.toFixed(4)}`,
        ],
      ]
    : [];

  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem", fontFamily: "var(--font-body), sans-serif" }}>
      <h1 style={{ fontFamily: "var(--font-display), serif" }}>Research metrics</h1>
      <p>Rates are computed from stored chat traces. Per-query traces stay in the log file.</p>
      {error ? <p>{error}</p> : null}
      <dl>
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: "1rem", padding: "0.4rem 0" }}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
