import { beforeEach, describe, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authenticate } from "../src/auth/auth.guard.ts";
import { handleAuth, type AuthDeps } from "../src/auth/auth.routes.ts";
import { AVATAR_MAX_BYTES, handleAvatar } from "../src/auth/avatar.store.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { getUserById, openDb, setBanned, sqliteAuthStore } from "../src/db/index.ts";
import { claimValid, issueClaim } from "../src/settings/setup.claim.ts";
import { getSetting } from "../src/settings/settings.store.ts";
import { stubOidc, type StubAccount } from "./stub.oidc.ts";

// test-only values
const ORIGIN = "https://market.test";
const IP = "1.1.1.1";
const PIC = "https://lh3.googleusercontent.com/a/pic1";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ann: StubAccount = { sub: "1001", email: "Ann.Lee@example.com", name: "Ann Lee", picture: PIC };

let t: number;
let db: Database;
let dir: string;
let s: Awaited<ReturnType<typeof stubOidc>>;
let d: AuthDeps;

beforeEach(async () => {
  t = Date.now();
  dir = mkdtempSync(join(tmpdir(), "market-google-"));
  db = openDb(join(dir, "market.db"));
  s = await stubOidc();
  s.pictures.set(PIC, new Response(PNG, { headers: { "content-type": "image/png" } }));
  d = {
    cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", googleClientId: s.clientId, googleClientSecret: s.clientSecret, sessionTtlMs: 60_000 },
    store: sqliteAuthStore(db), fetch: s.fetch, limiter: tokenBucket(100, 60_000), ipSalt: () => "salt", now: () => t,
    verifyClaim: (token) => claimValid(db, token, t), avatarsDir: join(dir, "avatars"),
  };
});

const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";
const get = (path: string, cookie = "") => handleAuth(new Request(`${ORIGIN}${path}`, { headers: { cookie } }), IP, d).then((r) => r!);

/** Full browser round trip: /auth/google/login → stub consent → /api/auth/callback/google. */
async function signIn(account: StubAccount, o: { next?: string; cookie?: string; mangleTx?: (tx: string) => string } = {}) {
  const r1 = await get(`/auth/google/login${o.next ? `?next=${encodeURIComponent(o.next)}` : ""}`);
  expect(r1.status).toBe(302);
  const tx = cookieOf(r1, "__Host-oauth_tx");
  const { code, state } = s.authorize(r1.headers.get("location")!, account);
  const cookie = [o.mangleTx ? o.mangleTx(tx) : tx, o.cookie].filter(Boolean).join("; ");
  return get(`/api/auth/callback/google?code=${code}&state=${state}`, cookie);
}

const sessionUser = (r: Response) =>
  authenticate(new Request(ORIGIN, { headers: { cookie: cookieOf(r, "__Host-session") } }), d.store, t)?.user ?? null;

describe("Google sign-in", () => {
  test("login redirects to Google with code flow, openid email profile, state, nonce, PKCE S256, select_account", async () => {
    const r = await get("/auth/google/login");
    const q = new URL(r.headers.get("location")!);
    expect(q.origin + q.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(q.searchParams)).toMatchObject({
      client_id: s.clientId, redirect_uri: `${ORIGIN}/api/auth/callback/google`, response_type: "code", scope: "openid email profile",
      code_challenge_method: "S256", prompt: "select_account",
    });
    expect(q.searchParams.get("state")!.length).toBeGreaterThan(30);
    expect(q.searchParams.get("nonce")!.length).toBeGreaterThan(30);
    expect(r.headers.get("set-cookie")).toContain("HttpOnly; Secure; SameSite=Lax");
  });

  test("happy path: new user by sub, verified email stored lower-case, session set, lands on /market", async () => {
    const r = await signIn(ann);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/market");
    expect(r.headers.getSetCookie().some((c) => c.startsWith("__Host-oauth_tx=;"))).toBe(true);
    const u = sessionUser(r)!;
    expect(u).toMatchObject({ role: "user", email: "ann.lee@example.com", displayName: "Ann Lee", handle: "ann-lee", githubId: null });
    // Same sub with a changed email updates the same account.
    const again = await signIn({ ...ann, email: "ann@example.org" });
    expect(sessionUser(again)!.id).toBe(u.id);
    expect(sessionUser(again)!.email).toBe("ann@example.org");
  });

  test("next: an allowed same-origin path wins; foreign, protocol-relative or forbidden paths fall back to home", async () => {
    expect((await signIn(ann, { next: "/build?x=1" })).headers.get("location")).toBe("/build?x=1");
    expect((await signIn(ann, { next: "//evil.test/x" })).headers.get("location")).toBe("/market");
    expect((await signIn(ann, { next: "https://evil.test/" })).headers.get("location")).toBe("/market");
    expect((await signIn(ann, { next: "/admin" })).headers.get("location")).toBe("/market");
  });

  test("sign-in rotates the session: the browser's old session id stops working", async () => {
    const first = await signIn(ann);
    const old = cookieOf(first, "__Host-session");
    const second = await signIn(ann, { cookie: old });
    expect(cookieOf(second, "__Host-session")).not.toBe(old);
    expect(authenticate(new Request(ORIGIN, { headers: { cookie: old } }), d.store, t)).toBeNull();
  });

  test("the older /auth/google/callback path is still served as an alias (same flow, new redirect_uri sent to Google)", async () => {
    const r1 = await get("/auth/google/login");
    const { code, state } = s.authorize(r1.headers.get("location")!, ann);
    const r = await get(`/auth/google/callback?code=${code}&state=${state}`, cookieOf(r1, "__Host-oauth_tx"));
    expect(r.status).toBe(302);
    expect(sessionUser(r)!.email).toBe("ann.lee@example.com");
  });

  test("bad or missing state is refused before any token call", async () => {
    const r1 = await get("/auth/google/login");
    const { code } = s.authorize(r1.headers.get("location")!, ann);
    expect((await get(`/api/auth/callback/google?code=${code}&state=forged`, cookieOf(r1, "__Host-oauth_tx"))).status).toBe(400);
    expect((await get(`/api/auth/callback/google?code=${code}&state=x`)).status).toBe(400);
    expect(s.tokenCalls).toBe(0);
  });

  test("PKCE: a wrong code_verifier is refused by the token endpoint and no session is made", async () => {
    const r = await signIn(ann, { mangleTx: (tx) => tx.replace(/^(__Host-oauth_tx=[^.]+)\.[^.]+/, "$1.wrongverifier") });
    expect(r.status).toBe(502);
    expect(cookieOf(r, "__Host-session")).toBe("");
  });

  for (const [what, tamper] of [
    ["aud", { aud: "someone-else" }], ["iss", { iss: "https://evil.test" }], ["exp", { exp: Math.floor(Date.now() / 1000) - 120 }],
    ["nonce", { nonce: "replayed" }], ["missing nonce", { nonce: undefined }],
  ] as const) {
    test(`id_token with bad ${what} is refused`, async () => {
      s.tamper = tamper;
      const r = await signIn(ann);
      expect(r.status).toBe(502);
      expect(cookieOf(r, "__Host-session")).toBe("");
    });
  }

  test("exp within the 60 s leeway and iss 'accounts.google.com' are accepted", async () => {
    s.tamper = { exp: Math.floor(t / 1000) - 30, iss: "accounts.google.com" };
    expect((await signIn(ann)).status).toBe(302);
  });

  test("a forged signature (right kid, wrong key) is refused", async () => {
    const forger = await s.rotate(false);
    s.signWith = { ...forger, kid: "k1" };
    expect((await signIn(ann)).status).toBe(502);
  });

  test("JWKS is cached; an unknown kid refetches once, at most once a minute", async () => {
    expect((await signIn(ann)).status).toBe(302);
    expect(s.jwksFetches).toBe(1);
    expect((await signIn(ann)).status).toBe(302);
    expect(s.jwksFetches).toBe(1); // cached (max-age)
    t += 61_000;
    s.signWith = await s.rotate(true); // Google rotated keys
    expect((await signIn(ann)).status).toBe(302);
    expect(s.jwksFetches).toBe(2);
    s.signWith = await s.rotate(true);
    expect((await signIn(ann)).status).toBe(502); // within a minute: no refetch
    expect(s.jwksFetches).toBe(2);
  });

  test("unverified email is refused with a 403 page and no account", async () => {
    const r = await signIn({ ...ann, email_verified: false });
    expect(r.status).toBe(403);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(await r.text()).toContain("Email not verified");
    expect(db.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 0 });
  });

  test("banned and deactivated accounts are refused with a page that says so", async () => {
    const id = sessionUser(await signIn(ann))!.id;
    setBanned(db, id, true);
    const banned = await signIn(ann);
    expect(banned.status).toBe(403);
    expect(await banned.text()).toContain("Account banned");
    expect(cookieOf(banned, "__Host-session")).toBe("");
    setBanned(db, id, false);
    db.run("UPDATE users SET deactivated_at = '2026-12-01T00:00:00Z' WHERE id = ?", [id]);
    const off = await signIn(ann);
    expect(off.status).toBe(403);
    expect(await off.text()).toContain("Account deactivated");
  });

  test("Google routes answer 503 when the client id/secret are not set", async () => {
    d.cfg = { ...d.cfg, googleClientSecret: "" };
    expect((await get("/auth/google/login")).status).toBe(503);
  });
});

describe("super-admin claim", () => {
  test("the claim cookie makes the first Google account super_admin exactly once; the claim is deleted", async () => {
    const token = issueClaim(db, t);
    const claim = `__Host-setup_claim=${token}`;
    const owner = await signIn(ann, { cookie: claim });
    expect(sessionUser(owner)!.role).toBe("super_admin");
    expect(owner.headers.get("location")).toBe("/admin");
    expect(owner.headers.getSetCookie().some((c) => c.startsWith("__Host-setup_claim=;"))).toBe(true);
    expect(getSetting(db, "SUPER_ADMIN_CLAIM")).toBeNull();
    const second = await signIn({ sub: "2002", email: "bob@example.com" }, { cookie: claim }); // replayed cookie
    expect(sessionUser(second)!.role).toBe("user");
  });

  test("no claim cookie (a stranger signing in first) → user; the claim stays for the owner", async () => {
    issueClaim(db, t);
    expect(sessionUser(await signIn(ann))!.role).toBe("user");
    expect(getSetting(db, "SUPER_ADMIN_CLAIM")).not.toBeNull();
  });

  test("an expired claim does not promote", async () => {
    const token = issueClaim(db, t - 86_400_001);
    expect(sessionUser(await signIn(ann, { cookie: `__Host-setup_claim=${token}` }))!.role).toBe("user");
  });

  test("console claim link sets the claim cookie in this browser and starts Google sign-in", async () => {
    const r = await get("/auth/google/claim?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/auth/google/login");
    expect(r.headers.get("set-cookie")).toStartWith("__Host-setup_claim=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG; Max-Age=86400");
    expect((await get("/auth/google/claim?token=<x>")).status).toBe(400);
  });
});

describe("avatars", () => {
  test("Google picture is stored once under data/avatars and served from /assets/avatars with safe headers", async () => {
    const u = sessionUser(await signIn(ann))!;
    expect(u.avatarUrl).toMatch(/^\/assets\/avatars\/[0-9a-f]{64}$/);
    s.pictures.clear(); // same URL again: no refetch needed
    expect(sessionUser(await signIn(ann))!.avatarUrl).toBe(u.avatarUrl);
    const res = (await handleAvatar(new Request(`${ORIGIN}${u.avatarUrl}`), d.avatarsDir!))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(await handleAvatar(new Request(`${ORIGIN}/assets/icons/x.png`), d.avatarsDir!)).toBeNull();
    expect((await handleAvatar(new Request(`${ORIGIN}/assets/avatars/${"0".repeat(64)}`), d.avatarsDir!))!.status).toBe(404);
  });

  test("oversized, non-image and non-Google pictures are not stored; sign-in still works", async () => {
    const big = "https://lh3.googleusercontent.com/a/big";
    const big2 = new Uint8Array(AVATAR_MAX_BYTES + 1);
    big2.set(PNG);
    s.pictures.set(big, new Response(big2, { headers: { "content-type": "image/png" } }));
    const html = "https://lh3.googleusercontent.com/a/html";
    s.pictures.set(html, new Response("<script>", { headers: { "content-type": "text/html" } }));
    for (const picture of [big, html, "https://evil.test/a.png", "http://lh3.googleusercontent.com/a/pic1"]) {
      const r = await signIn({ ...ann, sub: picture, picture });
      expect(r.status).toBe(302);
      expect(sessionUser(r)!.avatarUrl).toBeNull();
    }
  });
});

describe("sign out", () => {
  const post = (path: string, cookie: string) => handleAuth(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { cookie, origin: ORIGIN } }), IP, d).then((r) => r!);

  test("logout deletes this session and clears the cookie; logout-all ends every session of the user", async () => {
    const a = cookieOf(await signIn(ann), "__Host-session");
    const b = cookieOf(await signIn(ann), "__Host-session");
    const c = cookieOf(await signIn(ann), "__Host-session");
    const out = await post("/auth/logout", a);
    expect(out.status).toBe(204);
    expect(out.headers.get("set-cookie")).toStartWith("__Host-session=; Max-Age=0");
    expect(authenticate(new Request(ORIGIN, { headers: { cookie: a } }), d.store, t)).toBeNull();
    expect(authenticate(new Request(ORIGIN, { headers: { cookie: b } }), d.store, t)).not.toBeNull();
    expect((await post("/auth/logout-all", b)).status).toBe(204);
    expect(authenticate(new Request(ORIGIN, { headers: { cookie: c } }), d.store, t)).toBeNull();
    expect((await post("/auth/logout-all", c)).status).toBe(401);
  });

  test("deactivated users lose access through existing sessions too", async () => {
    const r = await signIn(ann);
    const id = sessionUser(r)!.id;
    db.run("UPDATE users SET deactivated_at = '2026-12-01T00:00:00Z' WHERE id = ?", [id]);
    expect(sessionUser(r)).toBeNull();
    expect(getUserById(db, id)!.deactivatedAt).not.toBeNull();
  });
});

test("GitHub callback refuses a deactivated account", async () => {
  const gh = { ...d, cfg: { ...d.cfg, githubClientId: "cid", githubClientSecret: "sec", githubLogin: true },
    fetch: async (url: string) => url.includes("access_token") ? Response.json({ access_token: "gho_x" }) : Response.json({ id: 42, login: "octo", name: null, avatar_url: null }) };
  const u = d.store.upsertUser({ githubId: 42, handle: "octo", displayName: "octo", avatarUrl: null });
  db.run("UPDATE users SET deactivated_at = '2026-12-01T00:00:00Z' WHERE id = ?", [u.id]);
  const r1 = (await handleAuth(new Request(`${ORIGIN}/auth/github/login`), IP, gh))!;
  const state = new URL(r1.headers.get("location")!).searchParams.get("state");
  const r2 = (await handleAuth(new Request(`${ORIGIN}/auth/github/callback?code=c&state=${state}`, { headers: { cookie: cookieOf(r1, "__Host-oauth_tx") } }), IP, gh))!;
  expect(r2.status).toBe(403);
  expect(cookieOf(r2, "__Host-session")).toBe("");
});
