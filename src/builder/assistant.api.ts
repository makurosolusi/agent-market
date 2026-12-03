/**
 * POST /v1/builder/chat {mode: "create"|"edit", form, messages}: the build assistant's event stream (plan.assistant.md).
 * Refusals before the stream starts are JSON errors (400 bad_field, 401, 429 rate_limited | message_limit | builder_budget | assistant_paused, 503 builder_disabled).
 * Events: text, tool, draft, proposal, ask, declined {message, retract}, error, done (assistant.service.ts); `: ping` every 5 s.
 * Null for any other path or method.
 */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { countModerationOnDay } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { readAssistantSettings } from "../settings/assistant.settings.ts";
import { cleanHistory } from "./assistant.history.ts";
import type { AssistantMode } from "./assistant.prompt.ts";
import { DECLINE_ACTION, runTurn } from "./assistant.service.ts";
import { sseResponse } from "./assistant.stream.ts";
import { sanitiseForm } from "./assistant.tools.ts";
import type { BuilderDeps } from "./builder.api.ts";
import { reserveMessage, utcDay } from "./builder.limits.ts";

/** Chat burst: 10 messages at once, refilling 10 per 100 s (6 a minute); the daily message setting is the real budget control. */
export const ASSISTANT_BURST = 10;
export const ASSISTANT_WINDOW_MS = 100_000;

export async function handleAssistant(req: Request, d: BuilderDeps): Promise<Response | null> {
  if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/builder/chat") return null;
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  if (!d.builder) return fail(503, "builder_disabled", "The AI assistant is not configured on this market; the manual editor still works");
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const mode: AssistantMode | null = body.mode === undefined || body.mode === "create" ? "create" : body.mode === "edit" ? "edit" : null;
  if (!mode) return fail(400, "bad_field", 'mode must be "create" or "edit"', { field: "mode" });
  const history = cleanHistory(body.messages);
  if (!history) return fail(400, "bad_field", "messages must end with a user message of 1-4000 characters", { field: "messages" });

  if (d.assistantLimiter && !d.assistantLimiter.take(`assistant:${p.user.id}`, d.now())) return fail(429, "rate_limited", "Too many messages in a minute; wait a little and retry");
  const day = utcDay(d.now());
  const settings = readAssistantSettings(d.db);
  if (countModerationOnDay(d.db, DECLINE_ACTION, p.user.id, day) >= settings.declinesBeforeBlock) {
    return fail(429, "assistant_paused", "The assistant is paused for you until tomorrow because several requests today were outside what it can help with. The manual editor still works.");
  }
  const slot = reserveMessage(d.db, d.builder, p.user.id, day, settings.dailyMessagesPerUser);
  if (!slot.ok) {
    return slot.reason === "user"
      ? fail(429, "message_limit", `Daily assistant limit reached (${settings.dailyMessagesPerUser} messages); try again tomorrow or use the manual editor`)
      : fail(429, "builder_budget", "The assistant's daily budget is used up; try again tomorrow or use the manual editor");
  }
  const turn = { cfg: d.builder, fetch: d.fetch, db: d.db, userId: p.user.id, day, mode, form: sanitiseForm(body.form), history, settings, now: d.now };
  return sseResponse(req.signal, (emit, signal) => runTurn({ ...turn, signal }, emit), { secret: d.builder.apiKey });
}
