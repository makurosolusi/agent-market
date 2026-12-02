import { sendJson } from "./account.client.ts";
import { MarketError } from "./market.client.ts";

/** Same limit the API enforces for review and comment text (src/db/reviews.repository.ts MAX_TEXT_CHARS). */
export const FEEDBACK_MAX_CHARS = 2000;

const enc = (id: string) => id.split("/").map(encodeURIComponent).join("/");

/** `PUT /v1/agents/{a}/{s}/review`: creates or replaces the caller's review; resolves to the fresh rating summary. */
export async function saveReview(agent: string, rating: number, body: string): Promise<{ average: number | null; count: number }> {
  const r = await sendJson<{ rating: { average: number | null; count: number } }>("PUT", `/v1/agents/${enc(agent)}/review`, { rating, body: body.trim() });
  return r!.rating;
}

/** `POST /v1/agents/{a}/{s}/comments`: resolves to the new comment id. */
export async function postComment(agent: string, body: string): Promise<string> {
  return (await sendJson<{ id: string }>("POST", `/v1/agents/${enc(agent)}/comments`, { body: body.trim() }))!.id;
}

/** `PATCH /v1/comments/{id}`: edits the caller's own comment. */
export const editComment = (id: string, body: string) => sendJson("PATCH", `/v1/comments/${encodeURIComponent(id)}`, { body: body.trim() });

/** User-facing text for a failed write: 401 asks to sign in again, 429 and field errors keep the API's own wording. */
export function writeError(e: unknown): string {
  if (!(e instanceof MarketError)) return (e as Error).message;
  if (e.status === 401) return "Your session ended, or this account can no longer post. Sign in again.";
  if (e.status === 429) return `${e.message} Please wait a bit and try again.`;
  return e.message;
}

/** Counter text is announced only when the draft nears the limit, so screen readers are not read every keystroke. */
export const nearLimit = (len: number) => len >= FEEDBACK_MAX_CHARS * 0.9;

/** Runs `fn` unless one run is still pending on the same lock (double-click / Enter-twice guard, safe before React re-renders). */
export async function runLocked(lock: { busy: boolean }, fn: () => Promise<void>): Promise<void> {
  if (lock.busy) return;
  lock.busy = true;
  try { await fn(); } finally { lock.busy = false; }
}
