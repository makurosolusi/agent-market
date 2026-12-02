const b64url = (b: Uint8Array): string => Buffer.from(b).toString("base64url");

/** 32 random bytes as base64url (256 bits). */
export const randomId = (): string => b64url(crypto.getRandomValues(new Uint8Array(32)));

export const sha256Hex = (s: string): string => new Bun.CryptoHasher("sha256").update(s).digest("hex");

/** PKCE S256 challenge: BASE64URL(SHA256(verifier)). */
export const pkceChallenge = (verifier: string): string =>
  b64url(new Bun.CryptoHasher("sha256").update(verifier).digest());
