/** POST /v1/builder/draft: signed-in authors get an AI draft plus lint/scan findings (plan 7). Null for any other path or method. */
import type { Database } from "bun:sqlite";
import type { AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import type { RateLimiter } from "../auth/rate.limit.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { refusal } from "../publish/publish.service.ts";
import { recordUsage, refundDraft, reserveDraft, utcDay, type BuilderConfig } from "./builder.limits.ts";
import { generateDraft, ModelError, type FetchLike } from "./builder.service.ts";

export interface BuilderDeps {
  db: Database;
  cfg: AuthConfig;
  store: AuthStore;
  /** null when ANTHROPIC_API_KEY is unset. */
  builder: BuilderConfig | null;
  fetch: FetchLike;
  /** Optional burst limiter keyed by user id (plan: 3 per minute). */
  limiter?: RateLimiter;
  now: () => number;
}

const GOAL_MIN = 10;
const GOAL_MAX = 2000;
const HINTS_MAX = 1000;

export async function handleBuilder(req: Request, d: BuilderDeps): Promise<Response | null> {
  if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/builder/draft") return null;
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  if (!d.builder) return fail(503, "builder_disabled", "The AI builder is not configured on this market; the manual editor still works");
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const goal = typeof body.goal === "string" ? body.goal.trim() : "";
  if (goal.length < GOAL_MIN || goal.length > GOAL_MAX) return fail(400, "bad_field", `goal must be ${GOAL_MIN}-${GOAL_MAX} characters`, { field: "goal" });
  if (body.kind !== undefined && body.kind !== "worker") return fail(400, "bad_field", 'only kind "worker" is accepted in v1', { field: "kind" });
  const hints = typeof body.hints === "string" ? body.hints.trim().slice(0, HINTS_MAX) : undefined;

  if (d.limiter && !d.limiter.take(`builder:${p.user.id}`, d.now())) return fail(429, "rate_limited", "Too many drafts in a minute; wait a little and retry");
  const day = utcDay(d.now());
  const slot = reserveDraft(d.db, d.builder, p.user.id, day);
  if (!slot.ok) {
    return slot.reason === "user"
      ? fail(429, "draft_limit", `Daily draft limit reached (${d.builder.userDailyDrafts}); try again tomorrow or write the agent in the manual editor`)
      : fail(429, "builder_budget", "The builder's daily budget is used up; try again tomorrow or write the agent in the manual editor");
  }
  try {
    const r = await generateDraft(d.builder, d.fetch, goal, hints);
    recordUsage(d.db, p.user.id, day, r.inputTokens, r.outputTokens, r.usd);
    const refused = refusal(r.lint, r.scan);
    return Response.json({
      draft: r.draft,
      findings: { ok: !refused, issues: r.lint.issues, scan: r.scan, reviewReasons: r.lint.reviewReasons, quality: r.lint.quality },
    });
  } catch (e) {
    refundDraft(d.db, p.user.id, day);
    if (e instanceof ModelError) {
      console.error(`builder: draft for user ${p.user.id} failed: ${e.message}`);
      return fail(502, "model_error", `${e.reason || "The AI builder could not produce a draft"}. You can also use the manual editor`);
    }
    throw e;
  }
}
