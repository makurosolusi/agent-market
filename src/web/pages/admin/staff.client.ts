/** Client for the /admin and /dev areas (src/admin/*, src/dev/*, src/publish/admin.api.ts). */
import { useState } from "react";
import type { AgentSummary } from "../../../contract/contract.types.ts";
import { sendJson, type Cursor, type LogItem } from "@/lib/account.client.ts";
import { pathHref } from "@/lib/path.route.ts";
import { useAsync, type Async } from "@/lib/use.async.ts";

export interface AdminCategory { slug: string; label: string; botIcon: string; sort: number; hidden: boolean }
export type UserRole = "user" | "admin" | "super_admin";
export type UserStatus = "active" | "banned" | "deactivated";
export interface DevUser {
  id: number; handle: string; displayName: string | null; email: string | null; avatarUrl?: string | null; role: UserRole; status: UserStatus;
  banReason: string | null; createdAt: string; lastLoginAt: string | null; bots?: number;
}
export const USER_SORTS = { "-joined": "Newest", joined: "Oldest", handle: "Handle A–Z", "-handle": "Handle Z–A", "-last": "Recently signed in", "-bots": "Most bots" } as const;
export type UserSort = keyof typeof USER_SORTS;
export interface UserQuery { q?: string; role?: string; status?: string; sort?: string; page?: number; limit?: number }
export interface UserPage {
  items: DevUser[]; total: number; activeSuperAdmins: number;
  facets: { role: Record<UserRole, number>; status: Record<UserStatus, number> };
}
export interface AuditItem extends LogItem { actorHandle?: string | null }
export interface UserDetail { user: DevUser; sessions: number; bots: { id: string; title: string; status: string }[]; activeSuperAdmins: number }
export type UserAction = "ban" | "unban" | "deactivate" | "reactivate" | "delete" | "role" | "signout";
export interface Invite { email: string; role: "admin" | "super_admin"; invitedByHandle?: string | null; createdAt: string }
export interface Flag { key: string; on: boolean; fromEnv: boolean; isDefault: boolean; /** Only in the answer to turning REQUIRE_REVIEW off: bots published from the queue. */ approved?: number }
export interface LogLine { seq: number; at: string; level: string; kind: "console" | "request"; text: string }
export interface SystemInfo {
  version: string; bun: string; uptimeSeconds: number; dbSizeBytes: number;
  migrations: { applied: number; latest: number };
  backups: { count: number; latest: { file: string; bytes: number } | null } | null;
  signingKeys: { keyId: string; validFrom: string; active: boolean }[];
  settings: { key: string; source: "env" | "db" | "unset" }[];
}

const ok = <T>(p: Promise<T | null>) => p.then((r) => r!);

export const getFeatured = () => ok(sendJson<{ items: AgentSummary[] }>("GET", "/v1/featured"));
export const setFeatured = (ids: string[]) => ok(sendJson<{ items: AgentSummary[] }>("PUT", "/v1/admin/featured", { ids }));
export const getAdminCategories = () => ok(sendJson<{ items: AdminCategory[] }>("GET", "/v1/admin/categories"));
/** `botIcon` omitted keeps the stored face (the seeded categories have none). */
export const saveCategory = (c: { slug: string; label: string; botIcon?: string; sort?: number; hidden: boolean }) =>
  sendJson("PUT", `/v1/admin/categories/${encodeURIComponent(c.slug)}`, { label: c.label, botIcon: c.botIcon, sort: c.sort, hidden: c.hidden });

export const listDevUsers = (f: UserQuery) =>
  ok(sendJson<UserPage>("GET", pathHref("/v1/dev/users", Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === undefined ? undefined : String(v)])))));
export const getDevUser = (id: number) => ok(sendJson<UserDetail>("GET", `/v1/dev/users/${id}`));
export const userAction = (id: number, action: UserAction, body?: { reason?: string; role?: UserRole }) =>
  sendJson("POST", `/v1/dev/users/${id}/${action}`, body ?? {});
export const userAudit = (id: number, cursor?: string | null) => ok(sendJson<Cursor<AuditItem>>("GET", pathHref(`/v1/dev/users/${id}/audit`, { cursor: cursor ?? undefined })));
export const listTeam = () => ok(sendJson<{ items: Invite[]; members: DevUser[] }>("GET", "/v1/dev/team"));
export const addTeamMember = (email: string, role: "admin" | "super_admin") => ok(sendJson<{ how: "promoted" | "invited" }>("POST", "/v1/dev/team", { email, role }));
export const removeInvite = (email: string) => sendJson("DELETE", `/v1/dev/team/${encodeURIComponent(email)}`);

export const getFlags = () => ok(sendJson<{ items: Flag[] }>("GET", "/v1/dev/flags"));
export const setFlag = (key: string, on: boolean, note?: string) => ok(sendJson<Flag>("PUT", `/v1/dev/flags/${key}`, note ? { on, note } : { on }));
export const getSystem = () => ok(sendJson<SystemInfo>("GET", "/v1/dev/system"));
export const backupNow = () => ok(sendJson<{ file: string }>("POST", "/v1/dev/system/backup"));
export const pruneSessions = () => ok(sendJson<{ removed: number }>("POST", "/v1/dev/system/prune-sessions"));
export const getLogs = (f: { level?: string; kind?: string; q?: string }) => ok(sendJson<{ items: LogLine[] }>("GET", pathHref("/v1/dev/logs", f)));

/**
 * A cursor-paged list: the first page loads when `key` changes; `more()` appends the next page; `reload()` starts over.
 * `extra` holds pages loaded after the first.
 */
export function usePaged<T>(load: (cursor: string | null) => Promise<Cursor<T>>, key: string) {
  const [n, setN] = useState(0);
  const [extra, setExtra] = useState<{ key: string; items: T[]; next: string | null; busy: boolean; error: Error | null }>({ key: "", items: [], next: null, busy: false, error: null });
  const first: Async<Cursor<T>> = useAsync(() => load(null), key, n);
  const fresh = extra.key === `${key}:${n}`;
  const items = first.state === "ready" ? [...first.data.items, ...(fresh ? extra.items : [])] : [];
  const next = first.state === "ready" ? (fresh && extra.items.length ? extra.next : first.data.nextCursor) : null;
  const more = () => {
    if (!next) return;
    const k = `${key}:${n}`;
    setExtra((e) => ({ ...(e.key === k ? e : { key: k, items: [], next: null, error: null }), busy: true }));
    load(next).then(
      (p) => setExtra((e) => ({ key: k, items: [...(e.key === k ? e.items : []), ...p.items], next: p.nextCursor, busy: false, error: null })),
      (error: Error) => setExtra((e) => ({ ...e, busy: false, error })),
    );
  };
  return { first, items, next, more, busy: fresh && extra.busy, moreError: fresh ? extra.error : null, reload: () => setN((x) => x + 1) };
}
