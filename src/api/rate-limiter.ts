interface RateBucket {
  tokens: number;
  lastRefill: number;
}

const buckets = new Map<string, RateBucket>();

const MAX_TOKENS = 20;
const REFILL_RATE = 1;
const REFILL_INTERVAL_MS = 3000;

export function checkRateLimit(key: string): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now();
  let bucket = buckets.get(key);

  if (!bucket) {
    bucket = { tokens: MAX_TOKENS, lastRefill: now };
    buckets.set(key, bucket);
  }

  // Refill tokens
  const elapsed = now - bucket.lastRefill;
  const refillCount = Math.floor(elapsed / REFILL_INTERVAL_MS) * REFILL_RATE;
  if (refillCount > 0) {
    bucket.tokens = Math.min(MAX_TOKENS, bucket.tokens + refillCount);
    bucket.lastRefill = now;
  }

  if (bucket.tokens > 0) {
    bucket.tokens--;
    return { allowed: true, retryAfterMs: 0 };
  }

  const retryAfterMs = REFILL_INTERVAL_MS - (now - bucket.lastRefill);
  return { allowed: false, retryAfterMs: Math.max(retryAfterMs, 1000) };
}

// Periodic cleanup of stale buckets (unref to allow process exit)
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  const staleThreshold = 5 * 60 * 1000;
  for (const [key, bucket] of buckets) {
    if (now - bucket.lastRefill > staleThreshold) {
      buckets.delete(key);
    }
  }
}, 60_000);
cleanupInterval.unref();
