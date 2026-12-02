import type { PackDetail, PackListResponse, PackSummary } from "../../contract/contract.pack.ts";
import { parsePackDetail, parsePackList } from "../../contract/contract.pack.validate.ts";
import { sendJson } from "./account.client.ts";

export interface PackQuery { q?: string; category?: string; sort?: "downloads" | "updated"; cursor?: string; limit?: number }
export type PackStatus = "listed" | "unlisted" | "withdrawn";
/** A pack in `GET /v1/me/packs`: the public summary plus whether it is listed. */
export interface MyPack extends PackSummary { status: PackStatus }
/** `POST /v1/packs`: members are pinned by id and version; the market adds each sha256 and signs. */
export interface PublishPackBody {
  slug: string; version: string; name: string; purpose: string; rules: string; category: string; tags: string[]; changelog: string;
  members: { id: string; version: string }[];
}

const qs = (o: object) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v));
  return p.size ? `?${p}` : "";
};
const need = <T>(v: T | null, what: string): T => {
  if (v === null) throw new Error(`The market sent an empty answer for ${what}`);
  return v;
};

/** `GET /v1/packs` with the given filters. */
export async function listPacks(query: PackQuery): Promise<PackListResponse> {
  return parsePackList(await sendJson("GET", `/v1/packs${qs(query)}`));
}

/** `GET /v1/packs/{author}/{slug}`; `id` is "author/slug". */
export async function getPack(id: string): Promise<PackDetail> {
  return parsePackDetail(await sendJson("GET", `/v1/packs/${id}`));
}

/** `GET /v1/me/packs`: the signed-in user's packs with their listing status. */
export async function listMyPacks(): Promise<MyPack[]> {
  const raw = need(await sendJson<{ items?: { status?: string }[] }>("GET", "/v1/me/packs"), "/v1/me/packs");
  const items = parsePackList({ items: raw.items ?? [], nextCursor: null }, "myPacks").items;
  return items.map((p, i) => ({ ...p, status: raw.items?.[i]?.status === "unlisted" ? "unlisted" : raw.items?.[i]?.status === "withdrawn" ? "withdrawn" : "listed" }));
}

/** `POST /v1/packs`: publishes version 1 or a new version of an existing slug; resolves to the pack id. */
export async function publishPack(authorHandle: string, body: PublishPackBody): Promise<string> {
  const r = await sendJson<{ id?: string }>("POST", "/v1/packs", body);
  return r?.id ?? `${authorHandle}/${body.slug}`;
}

/** `PATCH /v1/packs/{author}/{slug}`: list or unlist (author only). */
export const setPackListed = (id: string, listed: boolean) => sendJson("PATCH", `/v1/packs/${id}`, { status: listed ? "listed" : "unlisted" });

/** `DELETE /v1/packs/{author}/{slug}`; the API wants the slug typed back as `confirm`. */
export const deletePack = (id: string, confirm: string) => sendJson("DELETE", `/v1/packs/${id}`, { confirm });
