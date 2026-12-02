/** Public pack reads: GET /v1/packs, /v1/packs/{author}/{slug}, /v1/packs/{author}/{slug}/versions/{version}. Router delegates by path. */
import type { Database } from "bun:sqlite";
import type { PackDetail, PackListResponse, PackSummary, SignedPackManifest } from "../contract/contract.pack.ts";
import { getPack, getPackVersion, listPackVersions, listPacks, memberViews, recordPackDownload, type PackRow, type PackSort } from "../db/index.ts";
import { iconOf } from "../api/agents.map.ts";
import { badParam, CACHE, jsonEtag, notFound } from "../api/api.errors.ts";
import { isHandle, isSlug, isVersion, parseInstallId, parseLimit } from "../api/api.params.ts";

const SORTS: readonly PackSort[] = ["downloads", "updated"];
const QUERY_MAX = 100;
const FILTER_MAX = 64;
const DETAIL_VERSIONS = 20;

export const toPackSummary = (p: PackRow): PackSummary => ({
  id: `${p.authorHandle}/${p.slug}`, author: { handle: p.authorHandle, verified: p.authorVerified }, name: p.name, purpose: p.purpose,
  category: p.category, tags: p.tags, latestVersion: p.latestVersion!, members: p.members, tools: p.tools, downloads: p.downloads,
  createdAt: p.createdAt, updatedAt: p.updatedAt,
});

/** A pack served by link: listed or unlisted with a version; removed or unknown is null. */
function findPack(db: Database, author: string, slug: string): PackRow | null {
  const p = isHandle(author) && isSlug(slug) ? getPack(db, author, slug) : null;
  return p && p.status !== "removed" && p.latestVersion ? p : null;
}

function listApi(req: Request, db: Database): Response {
  const sp = new URL(req.url).searchParams;
  const lim = parseLimit(sp.get("limit"));
  if (lim instanceof Response) return lim;
  const sort = sp.get("sort") ?? "downloads";
  if (!SORTS.includes(sort as PackSort)) return badParam("sort", `sort must be one of ${SORTS.join(", ")}`);
  if ((sp.get("category") ?? "").length > FILTER_MAX) return badParam("category", "category is too long");
  const page = listPacks(db, { q: sp.get("q")?.slice(0, QUERY_MAX) || undefined, category: sp.get("category") || undefined, sort: sort as PackSort, cursor: sp.get("cursor") || undefined, limit: lim.limit });
  const body: PackListResponse = { items: page.items.map(toPackSummary), nextCursor: page.nextCursor };
  return jsonEtag(req, body, CACHE.list);
}

function detailApi(req: Request, db: Database, author: string, slug: string): Response {
  const p = findPack(db, author, slug);
  const v = p && getPackVersion(db, p.id, p.latestVersion!);
  if (!p || !v) return notFound(`No pack ${author}/${slug}`);
  const body: PackDetail = {
    ...toPackSummary(p), rules: v.rules, versions: listPackVersions(db, p.id, DETAIL_VERSIONS),
    memberList: memberViews(db, v.id).map(({ iconKind, iconRef, ratingAvg, ratingCount, ...m }) => ({
      ...m, icon: iconOf({ iconKind, iconRef }), rating: { average: ratingCount > 0 ? ratingAvg : null, count: ratingCount },
    })),
  };
  return jsonEtag(req, body, CACHE.list);
}

/** The signature stored at publish time, served verbatim. A 200 GET counts one download (X-Install-Id dedupes per day); a 304 does not. */
function manifestApi(req: Request, db: Database, author: string, slug: string, version: string): Response {
  const p = findPack(db, author, slug);
  const v = p && isVersion(version) ? getPackVersion(db, p.id, version) : null;
  if (!p || !v) return notFound(`No version ${version} of pack ${author}/${slug}`);
  const inst = parseInstallId(req);
  if (inst instanceof Response) return inst;
  const m: SignedPackManifest = {
    id: `${p.authorHandle}/${p.slug}`, version: v.version, division: { name: v.name, purpose: v.purpose, rules: v.rules },
    members: v.members, createdAt: v.createdAt, keyId: v.keyId, signature: v.signature,
  };
  const res = jsonEtag(req, m, CACHE.manifest);
  if (req.method === "GET" && res.status === 200) recordPackDownload(db, { packId: p.id, version: v.version, installId: inst.installId });
  return res;
}

/** `seg` is the path after /v1 split on "/" and decoded, starting with "packs". */
export function packsApi(req: Request, db: Database, seg: string[]): Response {
  if (seg.length === 1) return listApi(req, db);
  if (seg.length === 3) return detailApi(req, db, seg[1]!, seg[2]!);
  if (seg.length === 5 && seg[3] === "versions") return manifestApi(req, db, seg[1]!, seg[2]!, seg[4]!);
  return notFound("Unknown route");
}
