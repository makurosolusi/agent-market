import type { Draft } from "../../builder/builder.service.ts";
import type { AgentDetail } from "../../contract/contract.types.ts";
import { parseAgentDetail } from "../../contract/contract.validate.ts";
import { MarketError } from "./market.client.ts";

export interface LintReport { ok: boolean; issues: { code: string; message: string; field?: string; line?: number }[]; reviewReasons?: string[]; scan: { verdict: string; findings: { rule: string; line: number; promptLine?: number; message: string; severity: string }[] }; quality: number | null }

/** POSTs JSON to the market (session cookie); throws MarketError with the API's code and message. */
async function postJson<T>(path: string, body: unknown, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...init });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new MarketError(0, "network", `Could not reach the market (${path}): ${(cause as Error).message}`);
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new MarketError(res.status, j?.error?.code ?? "http_error", j?.error?.message ?? `The market answered ${res.status} for ${path}`, j?.error?.field);
  return j as T;
}

export const requestDraft = (goal: string, hints: string, signal?: AbortSignal) =>
  postJson<{ draft: Draft; findings: LintReport }>("/v1/builder/draft", { goal, kind: "worker", hints: hints || undefined }, { signal });
export const lintAgentMd = (agentMd: string, license: string) => postJson<LintReport>("/v1/publish/lint", { agentMd, meta: { license } });

export interface Listing { slug: string; title: string; summary: string; category: string; tags: string[]; license: string; iconKind: "bot" | "curated" | "png"; iconRef: string }
/** Creates the listing, then publishes version 1.0.0; returns the API status of the version ("listed" or "review"). */
export async function publishNew(l: Listing, agentMd: string): Promise<{ id: string; status: string }> {
  const created = await postJson<{ id: string }>("/v1/agents", l);
  return publishVersion(created.id, agentMd, "1.0.0", "Initial version", l.license);
}

/** Publishes a new immutable version of `id` ("author/slug"); status is "listed" or "review". */
export async function publishVersion(id: string, agentMd: string, version: string, changelog: string, license: string): Promise<{ id: string; status: string }> {
  const v = await postJson<{ status: string }>(`/v1/agents/${id}/versions`, { agentMd, version, changelog, meta: { license } });
  return { id, status: v.status };
}

/** Owner-only listing update (PATCH /v1/agents/{author}/{slug}). */
export const patchListing = (id: string, l: Omit<Listing, "slug">) => postJson<null>(`/v1/agents/${id}`, l, { method: "PATCH" });

/** Uploads a PNG; the server sanitises it and answers with the icon_ref (sha256). */
export async function uploadIcon(file: File): Promise<string> {
  const res = await fetch("/v1/icons", { method: "POST", headers: { "content-type": "image/png" }, body: file });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new MarketError(res.status, j?.error?.code ?? "http_error", j?.error?.message ?? `Upload failed (${res.status})`);
  return j.iconRef as string;
}

/** Owner/admin read for the editor: listing + newest agent.md, even while the version waits for review. Not counted as a download. */
export async function getMyAgent(id: string, signal?: AbortSignal): Promise<{ agent: AgentDetail; agentMd: string; review: string | null; status: string }> {
  const path = `/v1/me/agents/${id}`;
  let res: Response;
  try { res = await fetch(path, { signal, cache: "no-store", headers: { accept: "application/json" } }); } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new MarketError(0, "network", `Could not reach the market (${path}): ${(cause as Error).message}`);
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new MarketError(res.status, j?.error?.code ?? "http_error", j?.error?.message ?? `The market answered ${res.status} for ${path}`);
  return { agent: parseAgentDetail(j?.agent), agentMd: String(j?.agentMd ?? ""), review: typeof j?.review === "string" ? j.review : null, status: String(j?.status ?? "") };
}
