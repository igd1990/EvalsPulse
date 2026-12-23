const hits = new Map<string, { count: number; resetAt: number }>();

export function betaCodeRequired(): boolean {
  return Boolean((process.env.EVALSPULSE_BETA_CODE ?? "").trim());
}

export function betaCodeMatches(candidate: string | null | undefined): boolean {
  const expected = (process.env.EVALSPULSE_BETA_CODE ?? "").trim();
  if (!expected) return true;
  return (candidate ?? "").trim() === expected;
}

export function rateLimit(key: string, limit = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const row = hits.get(key);
  if (!row || now >= row.resetAt) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (row.count >= limit) return false;
  row.count += 1;
  return true;
}

export function clientKey(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "local";
  return req.headers.get("x-real-ip") || "local";
}
