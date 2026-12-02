import type { Database } from "bun:sqlite";
import { getIndex } from "../db/index.ts";
import { signIndex } from "../signing/manifest.sign.ts";
import type { Signer } from "../signing/key.store.ts";
import { CACHE, jsonEtag } from "./api.errors.ts";

/** GET /v1/index?since=: changes plus every revocation, signed so a mirror cannot hide a yank. */
export async function indexApi(req: Request, db: Database, signer: Signer): Promise<Response> {
  const snap = getIndex(db, new URL(req.url).searchParams.get("since"));
  return jsonEtag(req, await signIndex(snap, signer), CACHE.list);
}
