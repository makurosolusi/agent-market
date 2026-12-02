/**
 * Stub OIDC provider (test-only): a fresh RSA key, JWKS, ID-token signing and the authorize/token endpoints, so the
 * Google flow is tested without Google. In tests use `stubOidc().fetch` as the injected fetch.
 * Browser QA: `bun test/stub.oidc.ts` serves it on STUB_OIDC_PORT (default 4010); start the market with
 * OIDC_ISSUER_OVERRIDE=http://localhost:4010, GOOGLE_CLIENT_ID=stub-client, GOOGLE_CLIENT_SECRET=stub-secret.
 */
import { pkceChallenge } from "../src/auth/auth.crypto.ts";

const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const b64 = (v: string | Uint8Array | ArrayBuffer) => Buffer.from(typeof v === "string" ? v : new Uint8Array(v)).toString("base64url");

export interface StubAccount { sub: string; email: string; email_verified?: boolean; name?: string; picture?: string }

async function rsaKey(kid: string) {
  const pair = (await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { kid, privateKey: pair.privateKey, jwk: { kty: "RSA", n: jwk.n, e: jwk.e, kid, use: "sig", alg: "RS256" } };
}

export async function stubOidc(o: { issuer?: string; clientId?: string; clientSecret?: string; maxAgeSec?: number } = {}) {
  const issuer = o.issuer ?? "https://accounts.google.com";
  const clientId = o.clientId ?? "stub-client";
  const clientSecret = o.clientSecret ?? "stub-secret";
  const tokenUrl = issuer === "https://accounts.google.com" ? "https://oauth2.googleapis.com/token" : `${issuer}/token`;
  const jwksUrl = issuer === "https://accounts.google.com" ? "https://www.googleapis.com/oauth2/v3/certs" : `${issuer}/jwks`;
  let keys = [await rsaKey("k1")];
  const codes = new Map<string, { account: StubAccount; nonce: string; challenge: string; redirectUri: string }>();
  const s = {
    issuer, clientId, clientSecret, jwksFetches: 0, tokenCalls: 0,
    /** Per-test overrides of the next id_token's claims (aud, iss, exp, nonce…) or the signing key. */
    tamper: {} as Record<string, unknown>,
    signWith: null as null | Awaited<ReturnType<typeof rsaKey>>,
    pictures: new Map<string, Response>(),
    /** Adds a new signing key (rotation); `publish` false keeps it out of the JWKS (unknown kid). */
    async rotate(publish = true) {
      const k = await rsaKey(`k${keys.length + 1}`);
      if (publish) keys = [...keys, k];
      return k;
    },
    async sign(claims: Record<string, unknown>, k = keys[0]!): Promise<string> {
      const head = b64(JSON.stringify({ alg: "RS256", kid: k.kid, typ: "JWT" }));
      const body = b64(JSON.stringify(claims));
      return `${head}.${body}.${b64(await crypto.subtle.sign(ALG, k.privateKey, new TextEncoder().encode(`${head}.${body}`)))}`;
    },
    /** What the browser does at the provider: `account` consents; returns the callback query (code + state). */
    authorize(authorizeUrl: string, account: StubAccount): { code: string; state: string } {
      const q = new URL(authorizeUrl).searchParams;
      if (q.get("client_id") !== clientId || q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256") throw new Error("stub: bad authorize request");
      const code = crypto.randomUUID();
      codes.set(code, { account, nonce: q.get("nonce")!, challenge: q.get("code_challenge")!, redirectUri: q.get("redirect_uri")! });
      return { code, state: q.get("state")! };
    },
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      if (url === jwksUrl) {
        s.jwksFetches++;
        return Response.json({ keys: keys.map((k) => k.jwk) }, { headers: { "cache-control": `public, max-age=${o.maxAgeSec ?? 3600}` } });
      }
      if (url === tokenUrl) {
        s.tokenCalls++;
        const f = new URLSearchParams(String(init?.body));
        const c = codes.get(f.get("code") ?? "");
        codes.delete(f.get("code") ?? "");
        if (!c || f.get("client_id") !== clientId || f.get("client_secret") !== clientSecret || f.get("grant_type") !== "authorization_code"
          || f.get("redirect_uri") !== c.redirectUri || pkceChallenge(f.get("code_verifier") ?? "") !== c.challenge) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        const now = Math.floor(Date.now() / 1000);
        const { email_verified = true, ...a } = c.account;
        const id_token = await s.sign({ iss: issuer, aud: clientId, iat: now, exp: now + 3600, nonce: c.nonce, email_verified, ...a, ...s.tamper }, s.signWith ?? keys[0]);
        return Response.json({ access_token: "ya29.stub", id_token, token_type: "Bearer", expires_in: 3599 });
      }
      const pic = s.pictures.get(url);
      if (pic) return pic.clone();
      return new Response("stub: unknown url", { status: 404 });
    },
  };
  return s;
}

if (import.meta.main) {
  const port = Number(Bun.env.STUB_OIDC_PORT ?? 4010);
  const s = await stubOidc({ issuer: `http://localhost:${port}` });
  const page = (q: URLSearchParams) => `<!doctype html><meta charset="utf-8"><title>Stub sign-in</title><h1>Stub Google sign-in</h1>
<form method="post" action="/authorize?${q.toString().replace(/"/g, "&quot;")}"><label>Email <input name="email" type="email" required></label> <button>Continue</button></form>`;
  Bun.serve({
    port,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/authorize" && req.method === "GET") return new Response(page(url.searchParams), { headers: { "content-type": "text/html" } });
      if (url.pathname === "/authorize") {
        const email = String((await req.formData()).get("email")).toLowerCase();
        const { code, state } = s.authorize(req.url, { sub: `stub-${email}`, email, name: email.split("@")[0] });
        return Response.redirect(`${url.searchParams.get("redirect_uri")}?code=${code}&state=${state}`, 302);
      }
      return s.fetch(req.url.replace(/\/$/, ""), { body: await req.text() });
    },
  });
  console.log(`stub OIDC provider on http://localhost:${port} (client stub-client / stub-secret)`);
}
