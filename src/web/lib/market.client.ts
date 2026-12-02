import { parseAgentDetail, parseAgentList, parseError } from "../../contract/contract.validate.ts";
import type { AgentDetail, AgentListResponse } from "../../contract/contract.types.ts";
import type { Comment, Hirer, Page, Review } from "./market.types.ts";

/** A failed market call: `status` 0 means the network failed, `code` is the API error code when there was one, `field` the input it blames. */
export class MarketError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly field?: string) {
    super(message);
  }
}

/** GETs `path` (same origin unless `base` is set) and returns parsed JSON; throws `MarketError` on a network or API error. */
async function getJson(path: string, signal?: AbortSignal, base = "", cache?: RequestCache): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { signal, cache: cache ?? "no-cache", headers: { accept: "application/json" } });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new MarketError(0, "network", `Could not reach the market (${path}): ${(cause as Error).message}`);
  }
  let body: unknown = null;
  try { body = await res.json(); } catch { /* non-JSON body: reported by status below */ }
  if (!res.ok) {
    let e: { code: string; message: string } | null = null;
    try { e = parseError(body).error; } catch { /* not an ErrorResponse: generic message below */ }
    throw new MarketError(res.status, e?.code ?? "http_error", e?.message ?? `The market answered ${res.status} for ${path}`);
  }
  return body;
}

export interface ListQuery { q?: string; category?: string; sort?: "downloads" | "updated" | "rating"; cursor?: string; limit?: number }

/** `GET /v1/agents` with the given filters. */
export async function listAgents(query: ListQuery, signal?: AbortSignal, base?: string): Promise<AgentListResponse> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") qs.set(k, String(v));
  return parseAgentList(await getJson(`/v1/agents${qs.size ? `?${qs}` : ""}`, signal, base));
}

/** `GET /v1/agents/{author}/{slug}`; `id` is "author/slug". `cache: "no-store"` skips the 60 s public cache (the editor needs the current state). */
export async function getAgent(id: string, signal?: AbortSignal, base?: string, cache?: RequestCache): Promise<AgentDetail> {
  return parseAgentDetail(await getJson(`/v1/agents/${id}`, signal, base, cache));
}

/** Optional extras (reviews, comments, hirers): an unavailable list reads as empty, never as a page error. */
async function getExtra<T>(id: string, what: "reviews" | "comments" | "hirers", signal?: AbortSignal, base?: string): Promise<Page<T>> {
  try {
    const o = (await getJson(`/v1/agents/${id}/${what}`, signal, base)) as Partial<Page<T>> | null;
    return { items: Array.isArray(o?.items) ? o.items : [], nextCursor: typeof o?.nextCursor === "string" ? o.nextCursor : null };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { items: [], nextCursor: null };
  }
}
export const getReviews = (id: string, s?: AbortSignal, b?: string) => getExtra<Review>(id, "reviews", s, b);
export const getComments = (id: string, s?: AbortSignal, b?: string) => getExtra<Comment>(id, "comments", s, b);
export const getHirers = (id: string, s?: AbortSignal, b?: string) => getExtra<Hirer>(id, "hirers", s, b);
