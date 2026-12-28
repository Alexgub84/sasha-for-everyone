export interface RateLimiterOptions {
  max: number;
  windowMs: number;
}

export interface IRateLimiter {
  check(key: string): boolean;
  /** Number of live buckets. Exposed for observability and testing. */
  readonly size: number;
}

interface Bucket {
  count: number;
  windowStart: number;
}

const SWEEP_INTERVAL = 100; // evict expired buckets every N calls

export function createInMemoryRateLimiter(
  opts: RateLimiterOptions
): IRateLimiter {
  const buckets = new Map<string, Bucket>();
  let callCount = 0;

  function sweep(now: number): void {
    for (const [k, b] of buckets) {
      if (now - b.windowStart >= opts.windowMs) {
        buckets.delete(k);
      }
    }
  }

  return {
    get size(): number {
      return buckets.size;
    },

    check(key: string): boolean {
      const now = Date.now();

      callCount += 1;
      if (callCount % SWEEP_INTERVAL === 0) {
        sweep(now);
      }

      const bucket = buckets.get(key);
      if (!bucket || now - bucket.windowStart >= opts.windowMs) {
        buckets.set(key, { count: 1, windowStart: now });
        return true;
      }
      bucket.count += 1;
      return bucket.count <= opts.max;
    },
  };
}
