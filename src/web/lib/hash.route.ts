import { useEffect, useState } from "react";

export interface Route {
  /** Path after "#", e.g. "/agents/acme/demo". */
  path: string;
  params: URLSearchParams;
}

/** Parses a location hash such as "#/?q=review" into path + query params. */
export function parseHash(hash: string): Route {
  const [path = "", qs = ""] = hash.replace(/^#/, "").split("?");
  return { path: path || "/", params: new URLSearchParams(qs) };
}

/** Builds a hash link, dropping empty params. */
export function hashHref(path: string, params: Record<string, string | undefined> = {}): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return `#${path}${qs.size ? `?${qs}` : ""}`;
}

/** Hash link to an agent's detail page. `id` is "author/slug". */
export const agentHref = (id: string) => `#/agents/${id}`;

/** Current hash route, updated on `hashchange`. */
export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
