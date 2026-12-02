import { sha256Hex } from "./auth.crypto.ts";

export interface RateLimiter {
  /** True when the call is allowed. */
  take(key: string, now: number): boolean;
}

/** In-process token bucket: `capacity` burst, refilled evenly over `windowMs`. */
// ponytail: single-process memory map, entries never pruned between restarts; move to sqlite/Redis with a 2nd instance.
export function tokenBucket(capacity: number, windowMs: number): RateLimiter {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key, now) {
      const b = buckets.get(key) ?? { tokens: capacity, at: now };
      b.tokens = Math.min(capacity, b.tokens + ((now - b.at) / windowMs) * capacity);
      b.at = now;
      const ok = b.tokens >= 1;
      if (ok) b.tokens -= 1;
      buckets.set(key, b);
      return ok;
    },
  };
}

/** Rate-limit key for an IP: raw IPs are never stored (plan 10). Salt rotates daily via the jobs loop. */
export const ipKey = (ip: string, salt: string): string => sha256Hex(ip + salt);
