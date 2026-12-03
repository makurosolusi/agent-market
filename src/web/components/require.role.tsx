import { useEffect, type ReactNode } from "react";
import type { Me } from "@/lib/account.client.ts";
import type { Async } from "@/lib/use.async.ts";
import { loginHref, navigate } from "@/lib/path.route.ts";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";

/** Roles from PLAN/plan.accounts-roles.md §1, lowest first. The server (src/auth/roles.ts) enforces the real rules; this only picks the page. */
export type Need = "user" | "admin" | "super_admin";
const RANK: Record<string, number> = { user: 1, admin: 2, super_admin: 3 };

/** 0 for anonymous; an unknown role counts as a plain user. */
export const rankOf = (who: Pick<Me, "role"> | null): number => (who ? (RANK[who.role] ?? 1) : 0);
export const isAdmin = (who: Pick<Me, "role"> | null) => rankOf(who) >= RANK.admin!;
export const isSuperAdmin = (who: Pick<Me, "role"> | null) => rankOf(who) >= RANK.super_admin!;

/** Role a page path needs, or null when anyone may open it. */
export function needFor(path: string): Need | null {
  if (/^\/(profile(\/|$)|build\/(?!advanced$).)/.test(path)) return "user";
  if (/^\/admin(\/|$)/.test(path)) return "admin";
  if (/^\/dev(\/|$)/.test(path)) return "super_admin";
  return null;
}
export const canOpen = (who: Pick<Me, "role"> | null, path: string): boolean => {
  const need = needFor(path);
  return !need || rankOf(who) >= RANK[need]!;
};

/** Where a role lands after sign-in: users the market, admins and super admins the admin area. */
export const homeFor = (who: Pick<Me, "role"> | null): string => (isAdmin(who) ? "/admin" : "/market");

/** After sign-in: a same-origin `next` path the role may open, else `homeFor`. "//host" and "/\host" are other origins. */
export function afterLogin(who: Pick<Me, "role"> | null, next: string | null): string {
  if (!next || !/^\/(?![/\\])/.test(next) || next.startsWith("/login")) return homeFor(who);
  return canOpen(who, next.split(/[?#]/)[0]!) ? next : homeFor(who);
}

/** Page guard: skeleton while `me` loads, anonymous → /login?next=<here>, too low a role → 403 page. */
export function RequireRole({ me, need, children }: { me: Async<Me | null>; need: Need; children: ReactNode }) {
  const anon = me.state === "ready" && !me.data;
  useEffect(() => {
    if (anon) navigate(loginHref(`${location.pathname}${location.search}`), true);
  }, [anon]);
  if (me.state === "loading" || anon) return <div role="status" aria-label="Loading" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (me.state === "error") return <ErrorState message={me.error.message} onRetry={() => location.reload()} />;
  if (rankOf(me.data) < RANK[need]!) {
    return <StatusPage code={403} title="You don't have access to this page" hint={need === "super_admin" ? "Only super admins can open it." : "Only admins can open it."} />;
  }
  return children;
}
