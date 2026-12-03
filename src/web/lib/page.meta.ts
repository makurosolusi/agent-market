import { useEffect } from "react";
import { pageTitle } from "../../seo/seo.title.ts";
import type { Route } from "@/lib/path.route.ts";

/** Site name the server wrote into the page (og:site_name, from the settings); the build default when absent. */
const siteName = (): string => document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content || "agent-market";

/** Sets `document.title` (and the description when given) on client navigation; the server already put the same into the first HTML. `null` leaves the title alone. */
export function usePageMeta(page: string | null, description?: string): void {
  useEffect(() => {
    if (page === null) return;
    document.title = pageTitle(page, siteName());
    if (description) document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute("content", description);
  }, [page, description]);
}

const TITLES: Record<string, string> = {
  "/": "", "/market": "Browse bots", "/faces": "Bot faces", "/bots": "Bot faces", "/about": "About", "/build": "Build a bot", "/build/advanced": "Build a bot (advanced)", "/build/division": "Build a division", "/login": "Sign in", "/setup": "Set up",
};
const AREAS: [RegExp, string][] = [[/^\/profile(\/|$)/, "Your account"], [/^\/admin(\/|$)/, "Admin"], [/^\/dev(\/|$)/, "Developer tools"], [/^\/build\//, "Edit bot"]];

/** Page title of a route; null for bot pages (their page sets it once the bot has loaded) and unknown paths. */
export function titleOf(route: Route): string | null {
  if (/^\/market\/[^/]+\/[^/]+$/.test(route.path)) return null;
  const q = route.params.get("q");
  if (route.path === "/market" && q) return `Search: ${q}`;
  return TITLES[route.path] ?? AREAS.find(([re]) => re.test(route.path))?.[1] ?? null;
}
