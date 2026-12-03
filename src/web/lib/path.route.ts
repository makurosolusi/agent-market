import { useEffect, useState } from "react";

export interface Route {
  /** Real path, e.g. "/market/acme/demo". */
  path: string;
  params: URLSearchParams;
}

/** Sign-in page; `loginHref(next)` adds where to go afterwards. */
export const LOGIN_PATH = "/login";
export const loginHref = (next: string) => `${LOGIN_PATH}?next=${encodeURIComponent(next)}`;

/** Builds a link, dropping empty params. */
export function pathHref(path: string, params: Record<string, string | undefined> = {}): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return `${path}${qs.size ? `?${qs}` : ""}`;
}

/** Link to an agent's detail page. `id` is "author/slug". */
export const agentHref = (id: string) => `/market/${id}`;
/** Link to a division pack's detail page. `id` is "author/slug". */
export const packHref = (id: string) => `/divisions/${id}`;

/** Old hash-router links ("#/agents/a/s", "#/my-agents", "#/?q=x") mapped to their real path; null when `hash` is not one. */
export function legacyPath(hash: string): string | null {
  if (!hash.startsWith("#/")) return null;
  const [p = "/", qs = ""] = hash.slice(1).split("?");
  const map: Record<string, string> = { "/": "/market", "/my-agents": "/profile/bots", "/settings": "/admin/settings", "/moderation": "/admin", "/builder": "/build" };
  const path = p.startsWith("/agents/") ? `/market/${p.slice(8)}` : (map[p] ?? p);
  return `${path}${qs ? `?${qs}` : ""}`;
}

/** Pages that moved: old path -> new path (the URL is rewritten in place). */
const MOVED: Record<string, string> = { "/bots": "/faces" };
/** Where an old page path now lives, or null when it did not move. */
export const movedPath = (path: string): string | null => MOVED[path] ?? null;

const NAV_EVENT = "am:navigate";
const current = (): Route => ({ path: location.pathname, params: new URLSearchParams(location.search) });

/** Client-side navigation: updates the URL without a reload and re-renders `useRoute` users. */
export function navigate(to: string, replace = false): void {
  history[replace ? "replaceState" : "pushState"](null, "", to);
  window.dispatchEvent(new Event(NAV_EVENT));
  if (!replace) window.scrollTo(0, 0);
}

/** Paths the server answers itself (API, OAuth, files): links to them must load for real. */
const SERVER_PATH = /^\/(v1|auth|assets|\.well-known|_bun)(\/|$)/;

/** Document click handler: plain left clicks on same-origin page links navigate in place (so any `<a href="/x">` works, no Link component). */
export function onLinkClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin || SERVER_PATH.test(url.pathname)) return;
  const legacy = legacyPath(url.hash);
  if (!legacy && url.hash) return; // anchors (#main, /about#privacy): let the browser scroll to them
  e.preventDefault();
  navigate(legacy ?? `${url.pathname}${url.search}${url.hash}`);
}

/** Current route; follows `navigate`, back/forward, legacy "#/..." links and moved pages (both rewritten in place). */
export function useRoute(): Route {
  const [route, setRoute] = useState(current);
  useEffect(() => {
    const legacy = () => {
      const moved = movedPath(location.pathname);
      const p = legacyPath(location.hash) ?? (moved && `${moved}${location.search}`);
      if (p) history.replaceState(null, "", p);
      setRoute(current());
    };
    legacy();
    window.addEventListener(NAV_EVENT, legacy);
    window.addEventListener("popstate", legacy);
    window.addEventListener("hashchange", legacy);
    return () => { window.removeEventListener(NAV_EVENT, legacy); window.removeEventListener("popstate", legacy); window.removeEventListener("hashchange", legacy); };
  }, []);
  return route;
}
