import { beforeEach, expect, test } from "bun:test";
import { loadAuthConfig } from "../src/auth/auth.config.ts";
import { handleAuth, type AuthDeps } from "../src/auth/auth.routes.ts";
import { handleMe } from "../src/api/me.api.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { sha256Hex } from "../src/auth/auth.crypto.ts";
import { memoryStore } from "./auth.memory.store.ts";

const ORIGIN = "https://market.test";
let t = 1_000_000;
let mem: ReturnType<typeof memoryStore>;
let calls: string[];
let d: AuthDeps;

beforeEach(() => {
  mem = memoryStore();
  calls = [];
  t = 1_000_000;
  d = {
    cfg: { origin: ORIGIN, githubClientId: "cid", githubClientSecret: "sec", githubLogin: true, sessionTtlMs: 60_000 },
    store: mem.store,
    limiter: tokenBucket(5, 60_000),
    ipSalt: () => "salt",
    now: () => t,
    fetch: async (url, init) => { // GitHub stubbed: no network
      calls.push(url);
      if (url.includes("access_token")) {
        expect(JSON.parse(String(init?.body)).code_verifier).toBeTruthy();
        return Response.json({ access_token: "gho_x" });
      }
      return Response.json({ id: 42, login: "octo", name: null, avatar_url: "https://a/x.png" });
    },
  };
});

const cookieOf = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(name + "="))?.split(";")[0] ?? "";

async function login(): Promise<string> {
  const r1 = await handleAuth(new Request(`${ORIGIN}/auth/github/login`), "1.1.1.1", d);
  const loc = new URL(r1!.headers.get("location")!);
  expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
  const tx = cookieOf(r1!, "__Host-oauth_tx");
  const r2 = await handleAuth(
    new Request(`${ORIGIN}/auth/github/callback?code=c&state=${loc.searchParams.get("state")}`, { headers: { cookie: tx } }),
    "1.1.1.1", d,
  );
  expect(r2!.status).toBe(302);
  const set = r2!.headers.getSetCookie().find((c) => c.startsWith("__Host-session="))!;
  expect(set).toContain("HttpOnly");
  expect(set).toContain("Secure");
  expect(set).toContain("SameSite=Lax");
  return cookieOf(r2!, "__Host-session");
}

const post = (path: string, cookie: string, body?: unknown, origin: string | null = ORIGIN): Promise<Response> =>
  handleMe(new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { cookie, ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  }), d).then((r) => r!);

test("state mismatch -> 400, no GitHub call", async () => {
  const r1 = await handleAuth(new Request(`${ORIGIN}/auth/github/login`), "1.1.1.1", d);
  const tx = cookieOf(r1!, "__Host-oauth_tx");
  const r2 = await handleAuth(new Request(`${ORIGIN}/auth/github/callback?code=c&state=evil`, { headers: { cookie: tx } }), "1.1.1.1", d);
  expect(r2!.status).toBe(400);
  expect(calls).toEqual([]);
  const r3 = await handleAuth(new Request(`${ORIGIN}/auth/github/callback?code=c&state=x`), "1.1.1.1", d);
  expect(r3!.status).toBe(400);
});

test("login creates user + hashed session; GET /v1/me works", async () => {
  const cookie = await login();
  expect(mem.users.get(1)?.handle).toBe("octo");
  const sid = cookie.split("=")[1]!;
  expect(mem.sessions.has(sid)).toBe(false); // plaintext id never stored
  expect(mem.sessions.has(sha256Hex(sid))).toBe(true);
  const me = await handleMe(new Request(`${ORIGIN}/v1/me`, { headers: { cookie } }), d);
  expect((await me!.json()).handle).toBe("octo");
});

test("session expiry -> 401 and session removed", async () => {
  const cookie = await login();
  t += 60_001;
  const me = await handleMe(new Request(`${ORIGIN}/v1/me`, { headers: { cookie } }), d);
  expect(me!.status).toBe(401);
  expect(mem.sessions.size).toBe(0);
});

test("POST without matching Origin -> 403", async () => {
  const cookie = await login();
  expect((await post("/v1/me/tokens", cookie, { name: "ci" }, null)).status).toBe(403);
  expect((await post("/v1/me/tokens", cookie, { name: "ci" }, "https://evil.test")).status).toBe(403);
  expect((await post("/v1/me/tokens", cookie, { name: "ci" })).status).toBe(201);
});

test("token: hash stored, plaintext never; works as Bearer; revoke blocks", async () => {
  const cookie = await login();
  const body = await (await post("/v1/me/tokens", cookie, { name: "ci" })).json();
  expect(body.token.startsWith("amk_")).toBe(true);
  const stored = [...mem.tokens.values()][0]!;
  expect(stored.tokenHash).toBe(sha256Hex(body.token));
  expect(JSON.stringify(stored)).not.toContain(body.token);
  const listed = JSON.stringify(await (await handleMe(new Request(`${ORIGIN}/v1/me/tokens`, { headers: { cookie } }), d))!.json());
  expect(listed).not.toContain(body.token);

  const bearer = { headers: { authorization: `Bearer ${body.token}` } };
  expect((await handleMe(new Request(`${ORIGIN}/v1/me`, bearer), d))!.status).toBe(200);
  // tokens cannot mint tokens
  expect((await handleMe(new Request(`${ORIGIN}/v1/me/tokens`, { ...bearer, method: "POST", body: "{}" }), d))!.status).toBe(403);

  const del = await handleMe(new Request(`${ORIGIN}/v1/me/tokens/${body.id}`, { method: "DELETE", headers: { cookie, origin: ORIGIN } }), d);
  expect(del!.status).toBe(204);
  expect((await handleMe(new Request(`${ORIGIN}/v1/me`, bearer), d))!.status).toBe(401);
});

test("DELETE /v1/me removes user, sessions and tokens", async () => {
  const cookie = await login();
  await post("/v1/me/tokens", cookie, { name: "ci" });
  const r = await handleMe(new Request(`${ORIGIN}/v1/me`, { method: "DELETE", headers: { cookie, origin: ORIGIN } }), d);
  expect(r!.status).toBe(204);
  expect(mem.users.size + mem.sessions.size + mem.tokens.size).toBe(0);
});

test("auth endpoints rate limited per IP hash -> 429", async () => {
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await handleAuth(new Request(`${ORIGIN}/auth/github/login`), "9.9.9.9", d))!.status);
  expect(codes.slice(0, 5)).toEqual([302, 302, 302, 302, 302]);
  expect(codes[5]).toBe(429);
  expect((await handleAuth(new Request(`${ORIGIN}/auth/github/login`), "8.8.8.8", d))!.status).toBe(302);
});

test("GitHub routes answer 404 unless GITHUB_LOGIN=on", async () => {
  const off = { ...d, cfg: { ...d.cfg, githubLogin: false } };
  for (const path of ["/auth/github/login", "/auth/github/callback?code=c&state=x"]) {
    expect((await handleAuth(new Request(`${ORIGIN}${path}`), "1.1.1.1", off))!.status).toBe(404);
  }
  expect(loadAuthConfig({ PUBLIC_ORIGIN: ORIGIN }).githubLogin).toBe(false);
  expect(loadAuthConfig({ PUBLIC_ORIGIN: ORIGIN, GITHUB_LOGIN: "on" }).githubLogin).toBe(true);
  expect((await handleAuth(new Request(`${ORIGIN}/auth/github/login`), "1.1.1.1", d))!.status).toBe(302);
});
