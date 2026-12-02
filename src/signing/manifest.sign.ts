/** Signing of the `/v1/index` document (changed list + revocations): detached Ed25519 signature over canonical bytes. */
import { importPublicKey } from "../contract/contract.signature.ts";
import { SIGNING_ALG, type IndexResponse } from "../contract/contract.types.ts";
import type { Signer } from "./key.store.ts";

/**
 * Canonical bytes of an index: compact JSON, fixed key order at every level, UTF-8.
 * Served as the body's signature in a header (`X-Index-Signature` + `X-Key-Id`); the contract body itself is unchanged.
 */
export function canonicalIndexBytes(ix: IndexResponse): Uint8Array<ArrayBuffer> {
  const { etag, changed, revoked } = ix;
  return new TextEncoder().encode(JSON.stringify({
    etag,
    changed: changed.map(({ id, latestVersion, updatedAt }) => ({ id, latestVersion, updatedAt })),
    revoked: revoked.map(({ id, version, reason, at }) => ({ id, version, reason, at })),
  }));
}

export const signIndex = (ix: IndexResponse, signer: Signer) => signer.signBytes(canonicalIndexBytes(ix));

export async function verifyIndexSignature(ix: IndexResponse, signature: string, publicKeyB64: string): Promise<boolean> {
  return crypto.subtle.verify(SIGNING_ALG, await importPublicKey(publicKeyB64), Buffer.from(signature, "base64"), canonicalIndexBytes(ix));
}
