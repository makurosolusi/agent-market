import { SEMVER, KEBAB } from "../contract/contract.check.ts";
import type { AgentSort, ListOptions } from "../db/index.ts";
import { badParam } from "./api.errors.ts";

// same limits as the contract validators (not exported there)
const HANDLE_MAX = 39;
const SLUG_MAX = 64;
const SORTS: readonly AgentSort[] = ["downloads", "updated", "rating"];
const FILTER_MAX = 64;
const QUERY_MAX = 100;
const INSTALL_ID_MAX = 128;
const INSTALL_ID = /^[\x21-\x7e]+$/; // printable ASCII, no spaces

export const isHandle = (s: string): boolean => s.length <= HANDLE_MAX && KEBAB.test(s);
export const isSlug = (s: string): boolean => s.length <= SLUG_MAX && KEBAB.test(s);
export const isVersion = (s: string): boolean => s.length <= 64 && SEMVER.test(s);

/** Parses `limit` (positive integer; the db layer caps it at 50). */
export function parseLimit(raw: string | null, field = "limit"): { limit?: number } | Response {
  if (raw === null || raw === "") return {};
  if (!/^\d{1,6}$/.test(raw)) return badParam(field, `${field} must be a positive integer`);
  return { limit: Number(raw) };
}

/** Query of GET /v1/agents; bad values answer 400 naming the field. */
export function parseListQuery(sp: URLSearchParams): ListOptions | Response {
  const lim = parseLimit(sp.get("limit"));
  if (lim instanceof Response) return lim;
  const sort = sp.get("sort") ?? "downloads";
  if (!SORTS.includes(sort as AgentSort)) return badParam("sort", `sort must be one of ${SORTS.join(", ")}`);
  for (const f of ["category", "tag"]) if ((sp.get(f) ?? "").length > FILTER_MAX) return badParam(f, `${f} is too long`);
  return {
    q: sp.get("q")?.slice(0, QUERY_MAX) || undefined,
    category: sp.get("category") || undefined,
    tag: sp.get("tag") || undefined,
    sort: sort as AgentSort,
    cursor: sp.get("cursor") || undefined,
    limit: lim.limit,
  };
}

/** Optional X-Install-Id header: a client-generated id, hashed by the db layer; never stored raw. */
export function parseInstallId(req: Request): { installId: string | null } | Response {
  const v = req.headers.get("x-install-id");
  if (v === null) return { installId: null };
  if (v.length > INSTALL_ID_MAX || !INSTALL_ID.test(v)) return badParam("X-Install-Id", `X-Install-Id must be 1-${INSTALL_ID_MAX} printable characters`);
  return { installId: v };
}
