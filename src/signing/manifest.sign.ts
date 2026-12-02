/** Index signing with the market signer: the canonical bytes and verifier live in the contract; this adds the private-key side. */
import { canonicalIndexBytes } from "../contract/contract.signature.ts";
import type { IndexResponse } from "../contract/contract.types.ts";
import type { Signer } from "./key.store.ts";

/** Returns `ix` with `signature` and `keyId` added (see `verifyIndexSignature` in the contract). */
export async function signIndex(ix: IndexResponse, signer: Signer): Promise<IndexResponse> {
  const { etag, changed, revoked } = ix;
  return { etag, changed, revoked, signature: await signer.signBytes(canonicalIndexBytes(ix)), keyId: signer.keyId };
}
