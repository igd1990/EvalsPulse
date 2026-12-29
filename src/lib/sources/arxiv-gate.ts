const MIN_INTERVAL_MS = 3000;

let chain: Promise<void> = Promise.resolve();
let lastStartedAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One arXiv HTTP request at a time, at least 3 seconds apart. */
export function arxivRequest<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastStartedAt));
    if (wait > 0) await sleep(wait);
    lastStartedAt = Date.now();
    return task();
  });
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function fetchArxivApi(url: string, userAgent: string): Promise<Response> {
  return arxivRequest(() =>
    fetch(url, {
      headers: { "User-Agent": userAgent },
    }),
  );
}
