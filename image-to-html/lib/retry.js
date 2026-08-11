import { extractApiStatus, isDailyQuotaExhausted } from "./geminiErrors";

const DEFAULT_SCHEDULE_MS = [1000, 2000, 5000, 10000];
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export function isRetryableError(err) {
  if (err?.name === "AbortError") return false;
  // A day-scoped quota won't clear within any of our backoff delays —
  // retrying just burns ~18s for a request that can't possibly succeed.
  if (isDailyQuotaExhausted(err)) return false;
  const status = extractApiStatus(err);
  if (status != null) return RETRYABLE_STATUSES.has(status);
  return true; // no status at all = network-level failure — treat as transient
}

export async function withRetry(fn, { schedule = DEFAULT_SCHEDULE_MS, shouldRetry = isRetryableError, onRetry } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= schedule.length || !shouldRetry(err)) throw err;
      onRetry?.(err, attempt, schedule[attempt]);
      await new Promise((resolve) => setTimeout(resolve, schedule[attempt]));
      attempt += 1;
    }
  }
}

// Rejects with a {name:"TimeoutError"} error if `promise` doesn't settle in
// `ms`. Used for "first chunk" timeouts, never for total stream duration.
export function withTimeout(promise, ms, label = "operation") {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${ms}ms`);
      err.name = "TimeoutError";
      reject(err);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
