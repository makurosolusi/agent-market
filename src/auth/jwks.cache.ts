/** JWKS (RSA signing keys) cache for OIDC: honours Cache-Control max-age, refetches once on an unknown kid, at most once a minute. */
import type { Fetch } from "./github.oauth.ts";

const MIN_REFETCH_MS = 60_000;
const DEFAULT_MAX_AGE_SEC = 3600;
const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

export interface JwksCache {
  /** The verify key for `kid`, or null when the provider does not publish it. Throws when the JWKS cannot be fetched. */
  key(kid: string): Promise<CryptoKey | null>;
}

export function jwksCache(uri: string, f: Fetch, now: () => number): JwksCache {
  let keys = new Map<string, CryptoKey>();
  let expiresAt = 0;
  let fetchedAt = -Infinity;

  async function refresh(): Promise<void> {
    fetchedAt = now();
    const res = await f(uri);
    if (!res.ok) throw new Error(`jwks fetch ${uri} failed: ${res.status}`);
    const body = (await res.json()) as { keys?: (JsonWebKey & { kid?: string; use?: string })[] };
    const next = new Map<string, CryptoKey>();
    for (const k of body.keys ?? []) {
      if (k.kty !== "RSA" || !k.kid || (k.use && k.use !== "sig")) continue;
      next.set(k.kid, await crypto.subtle.importKey("jwk", { kty: k.kty, n: k.n, e: k.e }, ALG, false, ["verify"]));
    }
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? DEFAULT_MAX_AGE_SEC);
    keys = next;
    expiresAt = fetchedAt + maxAge * 1000;
  }

  return {
    async key(kid) {
      if (now() >= expiresAt) await refresh();
      else if (!keys.has(kid) && now() - fetchedAt >= MIN_REFETCH_MS) await refresh(); // key rotation
      return keys.get(kid) ?? null;
    },
  };
}

/** Verifies an RS256 JWS signature (`header.payload` signed) with `key`. */
export const verifyRs256 = (key: CryptoKey, signingInput: string, sig: Uint8Array<ArrayBuffer>): Promise<boolean> =>
  crypto.subtle.verify(ALG, key, sig, new TextEncoder().encode(signingInput));
