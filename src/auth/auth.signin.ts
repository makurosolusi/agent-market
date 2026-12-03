/** Shared end of every OAuth/OIDC callback: refuse blocked accounts, rotate the session, pick the landing page. */
import type { AuthConfig } from "./auth.config.ts";
import type { AuthStore, AuthUser } from "./auth.store.ts";
import { randomId, sha256Hex } from "./auth.crypto.ts";
import { canOpen, homeFor, isSuperAdmin } from "./roles.ts";
import { readCookie, SESSION_COOKIE, setCookie } from "./session.cookie.ts";

/** A same-origin path from `?next=`, or null. */
export function safeNext(next: string | null, origin: string): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  try {
    const u = new URL(next, origin);
    return u.origin === origin ? u.pathname + u.search : null;
  } catch {
    return null; // not a URL: no redirect target
  }
}

/** Where to go after sign-in: `next` when this user may open it, else the role's home. /setup only for a super admin (the wizard continues). */
export function landing(u: AuthUser, next: string | null): string {
  const path = next?.split("?")[0] ?? "";
  const ok = path === "/setup" ? isSuperAdmin(u) : path !== "/login" && canOpen(u, path);
  return next && ok ? next : homeFor(u);
}

const withCookies = (head: [string, string][], cookies: string[]): [string, string][] =>
  [...head, ...cookies.map((c): [string, string] => ["Set-Cookie", c])];

/** Static HTML for refusals a person sees after the provider redirect (banned, deactivated, unverified email). No user input is echoed. */
export const refusal = (status: number, title: string, text: string, cookies: string[], back = { href: "/", label: "Back to the market" }): Response =>
  new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1><p>${text}</p><p><a href="${back.href}">${back.label}</a></p>`, {
    status, headers: withCookies([["Content-Type", "text/html; charset=utf-8"], ["Content-Security-Policy", "default-src 'none'"]], cookies),
  });

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The refusal page for a banned or deactivated account, or null when it may sign in. */
export const blocked = (u: AuthUser, cookies: string[]): Response | null =>
  u.bannedAt ? refusal(403, "Account banned", `This account is banned from the market.${u.banReason ? ` Reason: ${escapeHtml(u.banReason)}` : ""}`, cookies)
    : u.deactivatedAt ? refusal(403, "Account deactivated", "This account is deactivated. Ask a market admin to reactivate it.", cookies) : null;

/** Starts a new session (this browser's old one, if any, is deleted: rotation) and redirects to `location`. */
export function signIn(req: Request, x: { cfg: AuthConfig; store: AuthStore; now: () => number }, u: AuthUser, location: string, cookies: string[]): Response {
  const old = readCookie(req, SESSION_COOKIE);
  if (old) x.store.deleteSession(sha256Hex(old));
  const sid = randomId();
  const now = x.now();
  x.store.createSession({ idHash: sha256Hex(sid), userId: u.id, expiresAt: now + x.cfg.sessionTtlMs, createdAt: now });
  const all = [...cookies, setCookie(SESSION_COOKIE, sid, Math.floor(x.cfg.sessionTtlMs / 1000))];
  return new Response(null, { status: 302, headers: withCookies([["Location", location]], all) });
}
