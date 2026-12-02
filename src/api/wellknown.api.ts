import type { WellKnown } from "../contract/contract.types.ts";
import { API_VERSION } from "../contract/contract.types.ts";
import type { Signer } from "../signing/key.store.ts";
import { CACHE, jsonEtag } from "./api.errors.ts";

export interface MarketInfo {
  name: string;
  /** Public origin, no trailing slash. */
  url: string;
  minClientVersion: string;
}

/** GET /.well-known/agent-market.json: identity plus the public key chain. */
export function wellKnownApi(req: Request, info: MarketInfo, signer: Signer): Response {
  const body: WellKnown = {
    apiVersion: API_VERSION, name: info.name, url: info.url, signingKeys: signer.chain,
    minClientVersion: info.minClientVersion, revokedUrl: "/v1/index",
  };
  return jsonEtag(req, body, CACHE.wellKnown);
}
