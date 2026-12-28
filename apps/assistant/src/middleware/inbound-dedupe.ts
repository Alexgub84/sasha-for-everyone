/**
 * Bounded in-memory set of already-seen inbound message ids. Meta's Cloud API
 * retries a webhook delivery until it gets a 200 (and occasionally re-sends
 * one it already got), so the same `messages[].id` can arrive twice — without
 * this the customer gets two AI replies for one message. FIFO eviction keeps
 * memory flat; single-process scope, same v1 limitation as the rate limiter
 * and the inbound coordinator.
 */
export interface IInboundDeduper {
  /** Returns true the FIRST time an id is seen, false on any repeat. */
  markSeen(id: string): boolean;
  size(): number;
}

export function createInboundDeduper(opts: { max: number }): IInboundDeduper {
  const max = Math.max(1, opts.max);
  // Map preserves insertion order → the first key is the oldest.
  const seen = new Map<string, true>();
  return {
    markSeen(id) {
      if (seen.has(id)) return false;
      seen.set(id, true);
      if (seen.size > max) {
        const oldest = seen.keys().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      return true;
    },
    size() {
      return seen.size;
    },
  };
}
