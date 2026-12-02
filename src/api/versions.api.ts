import type { Database } from "bun:sqlite";
import type { SignedManifest } from "../contract/contract.types.ts";
import { getVersion, recordDownload, recordHire } from "../db/index.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { authenticate } from "../auth/auth.guard.ts";
import { CACHE, jsonEtag, notFound, withEtag } from "./api.errors.ts";
import { isVersion, parseInstallId } from "./api.params.ts";
import { agentIdOf } from "./agents.map.ts";
import { findAgent, goneResponse } from "./agents.api.ts";

function lookup(db: Database, author: string, slug: string, version: string) {
  const a = findAgent(db, author, slug, { servable: true });
  const v = a && isVersion(version) ? getVersion(db, a.id, version) : null;
  return a && v ? { a, v } : null;
}

/** GET .../versions/{v}: the signature stored at publish time, served verbatim. */
export function manifestApi(req: Request, db: Database, author: string, slug: string, version: string): Response {
  const hit = lookup(db, author, slug, version);
  if (!hit) return goneResponse(db, author, slug) ?? notFound(`No version ${version} of ${author}/${slug}`);
  const { a, v } = hit;
  const m: SignedManifest = {
    id: agentIdOf(a), version: v.version, sha256: v.sha256, size: v.size, tools: v.tools, createdAt: v.createdAt, keyId: v.keyId, signature: v.signature,
  };
  return jsonEtag(req, m, CACHE.manifest);
}

/**
 * GET .../versions/{v}/file: the agent.md bytes exactly as stored. A GET counts one download
 * (X-Install-Id dedupes per day); a valid API token also records the hire (not for an archived bot). Archived bots keep serving installs. Yanked versions stay downloadable.
 */
export function fileApi(req: Request, db: Database, store: AuthStore, now: number, author: string, slug: string, version: string): Response {
  const hit = lookup(db, author, slug, version);
  if (!hit) return goneResponse(db, author, slug) ?? notFound(`No version ${version} of ${author}/${slug}`);
  const inst = parseInstallId(req);
  if (inst instanceof Response) return inst;
  const { a, v } = hit;
  const res = withEtag(req, new TextEncoder().encode(v.body), "text/markdown; charset=utf-8", CACHE.immutable, { "X-Content-Type-Options": "nosniff" });
  if (req.method === "GET" && res.status === 200) { // a 304 means the client already has the bytes: not a download
    recordDownload(db, { agentId: a.id, version: v.version, installId: inst.installId });
    const who = req.headers.get("authorization") ? authenticate(req, store, now) : null;
    if (who && !a.archivedAt) recordHire(db, { userId: who.user.id, agentId: a.id, version: v.version });
  }
  return res;
}
