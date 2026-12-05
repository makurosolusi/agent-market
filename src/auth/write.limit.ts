import { errorResponse } from "./auth.guard.ts";
import { tokenBucket, type RateLimiter } from "./rate.limit.ts";

export type WriteKind = "review" | "comment" | "report" | "publish" | "create";

/** Per-user caps per hour (burst = cap, refilled evenly). */
export const WRITE_CAPS: Record<WriteKind, number> = { review: 20, comment: 30, report: 10, publish: 20, create: 20 };
const WINDOW_MS = 3_600_000;

/** Per-user write limits; `check` returns the 429 response to send, or null when the call may go on. */
// ponytail: in-memory per process like tokenBucket; share through sqlite when a 2nd instance exists.
export function writeLimits(caps: Partial<Record<WriteKind, number>> = {}) {
  const cap = { ...WRITE_CAPS, ...caps };
  const buckets = Object.fromEntries((Object.keys(cap) as WriteKind[]).map((k) => [k, tokenBucket(cap[k], WINDOW_MS)])) as Record<WriteKind, RateLimiter>;
  return {
    check(kind: WriteKind, userId: number, now: number): Response | null {
      if (buckets[kind].take(String(userId), now)) return null;
      return errorResponse(429, "rate_limited", `Rate limit: at most ${cap[kind]} ${kind} actions per hour. Try again later.`, { "Retry-After": String(Math.ceil(WINDOW_MS / cap[kind] / 1000)) });
    },
  };
}
export type WriteLimits = ReturnType<typeof writeLimits>;
