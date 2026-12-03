import type { AgentIcon } from "../../contract/contract.types.ts";
import { MarketError } from "./market.client.ts";

/** `/v1/me`; the optional fields come from the accounts API (email is private, never shown to others). */
export interface Me {
  id: number; handle: string; displayName: string; role: "user" | "admin" | "super_admin";
  email?: string | null; avatarUrl?: string | null; showHiresPublic?: boolean; handleLocked?: boolean; createdAt?: string | null;
}
export interface QueueItem { id: number; agent: string | null; version: string | null; reason: string; createdAt: string; scan: { verdict?: string; findings?: { rule: string; line: number; message: string }[] } | null }
export interface ReportItem { id: number; target: string | null; targetKind: string; reason: string; note: string; createdAt: string }
export interface LogItem { id: number; actorId: number | null; action: string; targetKind: string; targetId: number; reason: string | null; createdAt: string }
export interface Cursor<T> { items: T[]; nextCursor: string | null }
export interface MyVersion { version: string; createdAt: string; yanked: { at: string; reason: string } | null; review: "pending" | "approved" | "rejected" | null }
export interface MyAgent { id: string; title: string; status: string; latestVersion: string | null; archivedAt?: string | null; downloads?: number; updatedAt?: string;
  icon?: AgentIcon; rating?: { average: number | null; count: number }; hires?: number; versions: MyVersion[] }

export const REPORT_REASONS = [
  ["malicious", "Malicious"], ["prompt-injection", "Prompt injection"], ["impersonation", "Impersonation"],
  ["license", "Licence problem"], ["spam", "Spam"], ["other", "Other"],
] as const;

/** Calls the market with the session cookie; 204 resolves to null, errors become MarketError with the API's code and message. */
export async function sendJson<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(path, { method, headers: { ...headers, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (cause) {
    throw new MarketError(0, "network", `Could not reach the market (${path}): ${(cause as Error).message}`);
  }
  if (res.status === 204) return null;
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new MarketError(res.status, j?.error?.code ?? "http_error", j?.error?.message ?? `The market answered ${res.status} for ${path}`);
  return j as T;
}

/** The signed-in user, or null when nobody is signed in or sign-in is off; /v1/session answers 200 either way (no 401 in the console). */
export async function getMe(): Promise<Me | null> {
  return (await sendJson<{ user: Me | null }>("GET", "/v1/session"))?.user ?? null;
}

/** Files a report; `target` is "author/slug" for an agent or the numeric id for a review or comment. */
export const fileReport = (kind: "agent" | "review" | "comment", target: string, reason: string, note: string) =>
  sendJson("POST", "/v1/reports", { kind, target, reason, note: note.trim() || undefined });

const page = (what: string, cursor?: string | null, action?: string) => {
  const qs = [cursor && `cursor=${encodeURIComponent(cursor)}`, action && `action=${encodeURIComponent(action)}`].filter(Boolean).join("&");
  return `/v1/admin/${what}${qs ? `?${qs}` : ""}`;
};
export const listQueue = (c?: string | null) => sendJson<Cursor<QueueItem>>("GET", page("queue", c));
export const listReports = (c?: string | null) => sendJson<Cursor<ReportItem>>("GET", page("reports", c));
/** Moderation log page; `action` narrows it to one kind of entry (e.g. "assistant.decline"). */
export const listLog = (c?: string | null, action?: string) => sendJson<Cursor<LogItem>>("GET", page("moderation-log", c, action));
export const approveItem = (id: number) => sendJson("POST", `/v1/admin/queue/${id}/approve`);
export const rejectItem = (id: number, reason: string) => sendJson("POST", `/v1/admin/queue/${id}/reject`, { reason });
export const resolveReport = (id: number, outcome: "actioned" | "dismissed") => sendJson("POST", `/v1/admin/reports/${id}/resolve`, { outcome });
export const yankVersion = (agent: string, version: string, reason: string) => sendJson("POST", `/v1/agents/${agent}/versions/${version}/yank`, { reason });
export const listMyAgents = () => sendJson<{ items: MyAgent[] }>("GET", "/v1/me/agents");
