/** Bounded async pool. `next++` is safe here: the increment runs synchronously between awaits. */
export async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const i = next;
        next += 1;
        if (i >= items.length) return;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

export function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { name?: string; status?: number; code?: string; message?: string; cause?: unknown };
  if (
    anyErr.name === "AbortError" ||
    anyErr.name === "TimeoutError" ||
    anyErr.name === "APIConnectionError" ||
    anyErr.name === "APIConnectionTimeoutError"
  ) {
    return true;
  }
  if (anyErr.code === "ECONNREFUSED" || anyErr.code === "ECONNRESET" || anyErr.code === "ETIMEDOUT") {
    return true;
  }
  if (typeof anyErr.status === "number" && (anyErr.status === 429 || anyErr.status >= 500)) return true;
  const msg = (anyErr.message ?? "").toLowerCase();
  if (
    /timeout|timed out|network|fetch failed|econnrefused|econnreset|socket|connection error|connection refused/.test(
      msg,
    )
  ) {
    return true;
  }
  if (anyErr.cause) return isRetryableError(anyErr.cause);
  return false;
}

export async function withRetries<T>(
  fn: () => Promise<T>,
  opts: { retries: number; isRetryable?: (err: unknown) => boolean; baseMs?: number },
): Promise<T> {
  const retries = Math.max(0, opts.retries);
  const isRetryable = opts.isRetryable ?? isRetryableError;
  const base = opts.baseMs ?? 400;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (attempt === retries || !isRetryable(err)) throw err;
      const jitter = Math.random() * base;
      await new Promise((r) => setTimeout(r, base * 2 ** attempt + jitter));
    }
  }
  throw last;
}
