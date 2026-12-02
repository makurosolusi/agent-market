import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueToken } from "../src/auth/api.token.ts";
import { handleAuth } from "../src/auth/auth.routes.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { generateDraft } from "../src/builder/builder.service.ts";
import { createLocalUser, getUserByHandle, listModerationLog, openDb, setRole, sqliteAuthStore } from "../src/db/index.ts";
import { loadAuthConfig } from "../src/auth/auth.config.ts";
import { sessionCookie, withFirstGithubAdmin } from "../src/settings/local.admin.ts";
import { handleSetup, type SetupDeps } from "../src/settings/setup.api.ts";
import { claimLinkAtStart, claimValid, withSetupClaim } from "../src/settings/setup.claim.ts";
import { effectiveEnv, getSetting, setSettings, settingsView } from "../src/settings/settings.store.ts";
import { loadOrCreateSigner } from "../src/signing/key.store.ts";
import { stubOidc } from "./stub.oidc.ts";

// test-only values
const HOST = "market.local:3000";
const ORIGIN = `http://${HOST}`;
const AI_KEY = "sk-proxy-secret-123";
const GH_SECRET = "gh-secret-456";
const PASSWORD = "correct horse battery";
const LOCAL = "127.0.0.1";
const REMOTE = "203.0.113.5";
const TOKEN = "setup-token-test-only";

async function deps(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "market-setup-"));
  const db = openDb(join(dir, "market.db"));
  const calls: { url: string; init: RequestInit }[] = [];
  let changes = 0;
  const d: SetupDeps = {
    db, env, store: sqliteAuthStore(db), signer: await loadOrCreateSigner({}, join(dir, "signing-key.json")), setupToken: TOKEN,
    fetch: async (url, init) => { calls.push({ url, init }); return Response.json({ content: [] }); },
    limiter: tokenBucket(100, 60_000), ipSalt: () => "salt", now: Date.now, onChange: () => { changes++; },
  };
  return { d, dir, calls, changes: () => changes };
}

const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { host: HOST, origin: ORIGIN, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

const GOOGLE = { GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "g-secret-test-only" };
const SETUP = {
  settings: { MARKET_NAME: "Team Market", PUBLIC_ORIGIN: `${ORIGIN}/`, ANTHROPIC_API_KEY: AI_KEY, BUILDER_BASE_URL: "https://proxy.test/", BUILDER_AUTH_HEADER: "bearer", BUILDER_MODEL: "my-model", GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: GH_SECRET, ...GOOGLE },
};
const cookieOf = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;

describe("setup endpoint", () => {
  test("non-local caller without the token gets 403; behind a proxy (X-Forwarded-For) localhost is not trusted", async () => {
    const { d } = await deps();
    expect((await handleSetup(req("POST", "/v1/setup", SETUP), REMOTE, d))!.status).toBe(403);
    expect((await handleSetup(req("POST", "/v1/setup", SETUP, { "x-forwarded-for": REMOTE }), LOCAL, d))!.status).toBe(403);
    expect((await handleSetup(req("POST", "/v1/setup", SETUP, { "x-setup-token": "wrong" }), REMOTE, d))!.status).toBe(403);
    const status = await (await handleSetup(req("GET", "/v1/setup/status"), REMOTE, d))!.json();
    expect(status).toMatchObject({ setUp: false, canSetUp: false });
  });

  test("a cross-site Origin is refused even from localhost", async () => {
    const { d } = await deps();
    expect((await handleSetup(req("POST", "/v1/setup", SETUP, { origin: "https://evil.test" }), LOCAL, d))!.status).toBe(403);
  });

  test("step 1 saves settings with the token, never echoes secrets, sets no session; setup stays open until the Google sign-in", async () => {
    const { d, changes } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", SETUP, { "x-setup-token": TOKEN }), REMOTE, d))!;
    expect(r.status).toBe(200);
    const text = await r.text();
    for (const secret of [AI_KEY, GH_SECRET, GOOGLE.GOOGLE_CLIENT_SECRET]) expect(text).not.toContain(secret);
    expect(JSON.parse(text)).toMatchObject({
      values: { MARKET_NAME: "Team Market", PUBLIC_ORIGIN: ORIGIN, BUILDER_BASE_URL: "https://proxy.test", BUILDER_AUTH_HEADER: "bearer" },
      secrets: { ANTHROPIC_API_KEY: true, GITHUB_CLIENT_SECRET: true, GOOGLE_CLIENT_SECRET: true },
    });
    expect(changes()).toBe(1);
    expect(r.headers.getSetCookie().some((c) => c.startsWith("__Host-session="))).toBe(false);
    const status = await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json();
    expect(status).toMatchObject({ setUp: false, canSetUp: true, googleSignIn: true, githubSignIn: false, localSignIn: false });
    expect(status.signingKey.fingerprint).toMatch(/^([0-9a-f]{4}:){7}[0-9a-f]{4}$/);
    // Saving again (fixing a typo) is allowed and replaces the claim.
    const again = (await handleSetup(req("POST", "/v1/setup", { settings: { GOOGLE_CLIENT_ID: "456-def.apps.googleusercontent.com" } }), LOCAL, d))!;
    expect(again.status).toBe(200);
    expect(cookieOf(again)).not.toBe(cookieOf(r));
  });

  test("without a Google client id and secret step 1 is refused and nothing is saved", async () => {
    const { d } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", { settings: { MARKET_NAME: "x", PUBLIC_ORIGIN: ORIGIN } }), LOCAL, d))!;
    expect(r.status).toBe(400);
    expect((await r.json()).error.field).toBe("GOOGLE_CLIENT_ID");
    const noSecret = (await handleSetup(req("POST", "/v1/setup", { settings: { PUBLIC_ORIGIN: ORIGIN, GOOGLE_CLIENT_ID: GOOGLE.GOOGLE_CLIENT_ID } }), LOCAL, d))!;
    expect((await noSecret.json()).error.field).toBe("GOOGLE_CLIENT_SECRET");
    expect(getSetting(d.db, "MARKET_NAME")).toBeNull();
    expect(getSetting(d.db, "SUPER_ADMIN_CLAIM")).toBeNull();
  });

  test("there is no local-password admin path: an `admin` body is ignored and password sign-in stays off", async () => {
    const { d } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", { ...SETUP, admin: { handle: "boss", password: PASSWORD } }), LOCAL, d))!;
    expect(r.status).toBe(200);
    expect(getUserByHandle(d.db, "boss")).toBeNull();
    expect(getSetting(d.db, "LOCAL_ADMIN_PASSWORD_HASH")).toBeNull();
    expect((await handleSetup(req("POST", "/auth/local/login", { handle: "boss", password: PASSWORD }), REMOTE, d))!.status).toBe(403);
  });

  test("GitHub sign-in shows as available only with GITHUB_LOGIN=on and client keys", async () => {
    const { d } = await deps({ GITHUB_LOGIN: "on" });
    await handleSetup(req("POST", "/v1/setup", SETUP), LOCAL, d);
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ githubSignIn: true });
  });

  test("rejects invalid values naming the field", async () => {
    const { d } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", { ...SETUP, settings: { ...SETUP.settings, BUILDER_BASE_URL: "ftp://x" } }), LOCAL, d))!;
    expect(r.status).toBe(400);
    expect((await r.json()).error.field).toBe("BUILDER_BASE_URL");
  });
});

describe("Google-first wizard: the claim sign-in makes the super admin and the wizard continues", () => {
  test("save client → stub Google sign-in with the claim cookie → super_admin, setup done, lands on /setup, settings writable", async () => {
    const { d } = await deps();
    const oidc = await stubOidc({ clientId: GOOGLE.GOOGLE_CLIENT_ID, clientSecret: GOOGLE.GOOGLE_CLIENT_SECRET });
    let rebuilt = 0;
    d.store = withSetupClaim(d.store, d.db, () => { rebuilt++; });
    const step1 = (await handleSetup(req("POST", "/v1/setup", { settings: { PUBLIC_ORIGIN: ORIGIN, ...GOOGLE } }), LOCAL, d))!;
    const claim = step1.headers.getSetCookie().find((c) => c.startsWith("__Host-setup_claim="))!.split(";")[0]!;
    const auth = { cfg: loadAuthConfig(effectiveEnv(d.db, d.env)), store: d.store, fetch: oidc.fetch, limiter: tokenBucket(100, 60_000), ipSalt: () => "s", now: Date.now, verifyClaim: (t: string) => claimValid(d.db, t, Date.now()) };
    const signIn = async (email: string, cookie = "") => {
      const login = (await handleAuth(new Request(`${ORIGIN}/auth/google/login?next=%2Fsetup`), LOCAL, auth))!;
      const tx = login.headers.getSetCookie()[0]!.split(";")[0]!;
      const { code, state } = oidc.authorize(login.headers.get("location")!, { sub: `sub-${email}`, email });
      return (await handleAuth(new Request(`${ORIGIN}/api/auth/callback/google?code=${code}&state=${state}`, { headers: { cookie: [tx, cookie].filter(Boolean).join("; ") } }), LOCAL, auth))!;
    };

    const stranger = await signIn("stranger@example.com"); // no claim cookie: an ordinary user, setup not done
    expect(stranger.headers.get("location")).toBe("/market");
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ setUp: false });

    const owner = await signIn("owner@example.com", claim);
    expect(owner.status).toBe(302);
    expect(owner.headers.get("location")).toBe("/setup");
    const session = owner.headers.getSetCookie().find((c) => c.startsWith("__Host-session="))!.split(";")[0]!;
    expect(getUserByHandle(d.db, "owner")!.role).toBe("super_admin");
    expect(getUserByHandle(d.db, "stranger")!.role).toBe("user");
    expect(rebuilt).toBe(1);
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ setUp: true, canSetUp: false });
    expect((await handleSetup(req("POST", "/v1/setup", { settings: GOOGLE }), LOCAL, d))!.status).toBe(409);

    // The rest of the wizard runs as the signed-in super admin through the admin settings API.
    const put = (await handleSetup(req("PUT", "/v1/admin/settings", { settings: { MARKET_NAME: "Owner Market", PUBLIC_ORIGIN: ORIGIN, BUILDER_MODEL: "m" } }, { cookie: session }), REMOTE, d))!;
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ values: { MARKET_NAME: "Owner Market", BUILDER_MODEL: "m" } });
    expect((await signIn("late@example.com", claim)).headers.get("location")).toBe("/market"); // the claim worked once
  });

  test("a super admin creates a one-time link for another Google account; admins cannot", async () => {
    const { d } = await deps();
    setSettings(d.db, { PUBLIC_ORIGIN: ORIGIN, SETUP_DONE: "1", ...GOOGLE });
    const bearer = (role: "admin" | "super_admin") => {
      const u = d.store.upsertUser({ githubId: role === "admin" ? 51 : 52, handle: role.replace("_", "-"), displayName: role, avatarUrl: null });
      setRole(d.db, u.id, role);
      return { authorization: `Bearer ${issueToken(d.store, u.id, "t", ["publish"], Date.now()).token}` };
    };
    expect((await handleSetup(req("POST", "/v1/admin/claim", undefined, bearer("admin")), REMOTE, d))!.status).toBe(403);
    const r = (await handleSetup(req("POST", "/v1/admin/claim", undefined, bearer("super_admin")), REMOTE, d))!;
    expect(r.status).toBe(201);
    const { url } = await r.json();
    expect(url).toStartWith(`${ORIGIN}/auth/google/claim?token=`);
    const token = new URL(url).searchParams.get("token")!;
    expect(claimValid(d.db, token, Date.now())).toBe(true);
    expect(JSON.stringify(listModerationLog(d.db).items)).not.toContain(token);
  });
});

describe("password sign-in and the settings page", () => {
  let d: SetupDeps;
  let cookie = "";
  beforeAll(async () => {
    d = (await deps()).d;
    await handleSetup(req("POST", "/v1/setup", SETUP), LOCAL, d);
    setSettings(d.db, { SETUP_DONE: "1" });
    const u = d.store.upsertGoogleUser({ sub: "root", email: "root@example.com", claimSuperAdmin: true });
    cookie = sessionCookie(d.store, loadAuthConfig(effectiveEnv(d.db, d.env)), u.id, Date.now()).split(";")[0]!;
  });

  test("settings page is admin-only", async () => {
    expect((await handleSetup(req("GET", "/v1/admin/settings"), LOCAL, d))!.status).toBe(401);
    const u = d.store.upsertUser({ githubId: 77, handle: "pleb", displayName: "pleb", avatarUrl: null });
    const bearer = `Bearer ${issueToken(d.store, u.id, "t", ["publish"], Date.now()).token}`;
    expect((await handleSetup(req("GET", "/v1/admin/settings", undefined, { authorization: bearer }), LOCAL, d))!.status).toBe(403);
    expect((await handleSetup(req("PUT", "/v1/admin/settings", { settings: { BUILDER_MODEL: "x" } }, { authorization: bearer }), LOCAL, d))!.status).toBe(403);
    const view = (await handleSetup(req("GET", "/v1/admin/settings", undefined, { cookie }), LOCAL, d))!;
    expect(view.status).toBe(200);
    expect(await view.text()).not.toContain(AI_KEY);
    const put = (await handleSetup(req("PUT", "/v1/admin/settings", { settings: { BUILDER_MODEL: "other-model", ANTHROPIC_API_KEY: "" } }, { cookie }), LOCAL, d))!;
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ values: { BUILDER_MODEL: "other-model" }, secrets: { ANTHROPIC_API_KEY: true } }); // "" keeps the key
  });

  test("Test connection calls <base>/v1/messages with the bearer header and needs admin after setup", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const dd = { ...d, fetch: async (url: string, init: RequestInit) => { calls.push({ url, init }); return Response.json({ content: [] }); } };
    expect((await handleSetup(req("POST", "/v1/setup/test-ai", { settings: {} }), LOCAL, dd))!.status).toBe(401);
    const r = (await handleSetup(req("POST", "/v1/setup/test-ai", { settings: { BUILDER_BASE_URL: "https://other-proxy.test" } }, { cookie }), LOCAL, dd))!;
    expect(await r.json()).toMatchObject({ ok: true });
    expect(calls[0]!.url).toBe("https://other-proxy.test/v1/messages");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${AI_KEY}`);
  });
});

describe("settings resolution", () => {
  test(".env.example sets only what the wizard cannot (PORT, HOST, DATA_DIR); everything else is a commented-out override", async () => {
    const lines = (await Bun.file(join(import.meta.dir, "../.env.example")).text()).split("\n");
    expect(lines.filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split("=")[0])).toEqual(["PORT", "HOST", "DATA_DIR"]);
    expect(lines.some((l) => l.startsWith("# GOOGLE_CLIENT_ID="))).toBe(true);
  });

  test("a non-empty env var wins over the stored value and is reported as fromEnv", async () => {
    const { d } = await deps({ BUILDER_MODEL: "env-model", ANTHROPIC_API_KEY: "" });
    setSettings(d.db, { BUILDER_MODEL: "db-model", ANTHROPIC_API_KEY: AI_KEY });
    expect(effectiveEnv(d.db, d.env)).toMatchObject({ BUILDER_MODEL: "env-model", ANTHROPIC_API_KEY: AI_KEY });
    expect(settingsView(d.db, d.env).fromEnv).toEqual(["BUILDER_MODEL"]);
  });

  test("builder sends the draft to the custom base URL with Authorization: Bearer (no x-api-key)", async () => {
    const c = loadBuilderConfig({ ANTHROPIC_API_KEY: AI_KEY, BUILDER_BASE_URL: "https://proxy.test/", BUILDER_AUTH_HEADER: "bearer", BUILDER_MODEL: "my-model" })!;
    let seen: { url: string; headers: Record<string, string>; body: { model: string } } | null = null;
    await generateDraft(c, async (url, init) => {
      seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
      return new Response("down", { status: 500 });
    }, "reviews pull requests").catch(() => {});
    expect(seen!.url).toBe("https://proxy.test/v1/messages");
    expect(seen!.headers.authorization).toBe(`Bearer ${AI_KEY}`);
    expect(seen!.headers["x-api-key"]).toBeUndefined();
    expect(seen!.body.model).toBe("my-model");
    expect(loadBuilderConfig({ ANTHROPIC_API_KEY: AI_KEY })!).toMatchObject({ apiUrl: "https://api.anthropic.com/v1/messages", authHeader: "x-api-key" });
  });

  test("with GITHUB_LOGIN=on but no GitHub OAuth settings the GitHub routes answer 503 github_disabled", async () => {
    const { d } = await deps();
    const auth = { cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", githubLogin: true, sessionTtlMs: 1000 }, store: d.store, fetch, limiter: tokenBucket(10, 60_000), ipSalt: () => "s", now: Date.now };
    const r = (await handleAuth(new Request(`${ORIGIN}/auth/github/login`), LOCAL, auth))!;
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe("github_disabled");
  });

  test("GITHUB_LOGIN can be stored as a setting, and only 'on' is accepted", async () => {
    const { d } = await deps();
    expect((await handleSetup(req("POST", "/v1/setup", { ...SETUP, settings: { ...SETUP.settings, GITHUB_LOGIN: "yes" } }), LOCAL, d))!.status).toBe(400);
    await handleSetup(req("POST", "/v1/setup", { ...SETUP, settings: { ...SETUP.settings, GITHUB_LOGIN: "on" } }), LOCAL, d);
    expect(effectiveEnv(d.db, d.env).GITHUB_LOGIN).toBe("on");
  });

  test("legacy ADMIN_FIRST_GITHUB: the first GitHub sign-in becomes super_admin, the second does not", async () => {
    const { d } = await deps();
    setSettings(d.db, { ADMIN_FIRST_GITHUB: "1" });
    const store = withFirstGithubAdmin(d.store, d.db);
    expect(store.upsertUser({ githubId: 1, handle: "first", displayName: "first", avatarUrl: null }).role).toBe("super_admin");
    expect(store.upsertUser({ githubId: 2, handle: "second", displayName: "second", avatarUrl: null }).role).toBe("user");
  });
});

describe("the super-admin claim", () => {
  const googleSetup = { settings: { MARKET_NAME: "Team Market", PUBLIC_ORIGIN: ORIGIN, ...GOOGLE } };

  test("step 1 sets a one-time claim cookie; only its hash is stored", async () => {
    const { d } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", googleSetup), LOCAL, d))!;
    const claim = r.headers.getSetCookie().find((c) => c.startsWith("__Host-setup_claim="))!;
    expect(claim).toContain("HttpOnly");
    expect(claim).toContain("Max-Age=86400");
    const token = claim.split(";")[0]!.split("=")[1]!;
    expect(getSetting(d.db, "SUPER_ADMIN_CLAIM")).not.toContain(token);
    expect(claimValid(d.db, token, Date.now())).toBe(true);
    expect(claimValid(d.db, "x".repeat(43), Date.now())).toBe(false);
    expect(claimValid(d.db, token, Date.now() + 86_400_001)).toBe(false); // 24 h
  });

  test("LOCAL_LOGIN: off on a fresh Google install, on when local accounts exist, and the setting wins", async () => {
    const login = (dd: SetupDeps) => handleSetup(req("POST", "/auth/local/login", { handle: "ann", password: PASSWORD }), REMOTE, dd).then((r) => r!);
    const { d } = await deps();
    await handleSetup(req("POST", "/v1/setup", googleSetup), LOCAL, d);
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ localSignIn: false });
    expect((await login(d)).status).toBe(403);
    createLocalUser(d.db, "ann", await Bun.password.hash(PASSWORD)); // e.g. made by an admin, or an upgraded install
    expect((await login(d)).status).toBe(204);
    setSettings(d.db, { LOCAL_LOGIN: "off" });
    expect((await login(d)).status).toBe(403);
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ localSignIn: false });
  });

  test("console claim link at start: only when set up with Google and no active super_admin; it replaces the old claim", async () => {
    const { d } = await deps();
    expect(claimLinkAtStart(d.db, d.env, Date.now())).toBeNull(); // not set up
    await handleSetup(req("POST", "/v1/setup", googleSetup), LOCAL, d);
    expect(claimLinkAtStart(d.db, d.env, Date.now())).toBeNull(); // wizard still open: step 1 issues claims itself
    setSettings(d.db, { SETUP_DONE: "1" }); // an older install that finished without a super admin
    const before = getSetting(d.db, "SUPER_ADMIN_CLAIM");
    const link = claimLinkAtStart(d.db, d.env, Date.now())!;
    expect(link).toStartWith(`${ORIGIN}/auth/google/claim?token=`);
    expect(getSetting(d.db, "SUPER_ADMIN_CLAIM")).not.toBe(before);
    expect(claimValid(d.db, new URL(link).searchParams.get("token")!, Date.now())).toBe(true);
    d.store.upsertGoogleUser({ sub: "s1", email: "owner@example.com", claimSuperAdmin: true });
    expect(claimLinkAtStart(d.db, d.env, Date.now())).toBeNull();
  });
});

describe("src/server.ts with no configuration", () => {
  let proc: ReturnType<typeof Bun.spawn>;
  let base = "";
  let dir = "";
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "market-noenv-"));
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    base = `http://localhost:${port}`;
    // Only the minimal env (.env.example): port, host and data dir; no key, origin, Google or AI settings.
    proc = Bun.spawn(["bun", join(import.meta.dir, "../src/server.ts")], {
      env: { PATH: Bun.env.PATH, NODE_ENV: "production", PORT: String(port), HOST: "127.0.0.1", DATA_DIR: join(dir, "data") },
      stdout: "ignore", stderr: "ignore",
    });
    for (let i = 0; i < 50; i++) {
      if (await fetch(`${base}/v1/setup/status`).then((r) => r.ok, () => false)) return;
      await Bun.sleep(100);
    }
    throw new Error("server.ts did not start without env");
  });
  afterAll(() => proc.kill());

  test("every page redirects to /setup, the wizard page is served, and the key is generated 0600", async () => {
    for (const p of ["/", "/anything"]) {
      const r = await fetch(`${base}${p}`, { redirect: "manual" });
      expect(r.status).toBe(302);
      expect(new URL(r.headers.get("location")!, base).pathname).toBe("/setup");
    }
    const page = await fetch(`${base}/setup`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<div id="root">');
    expect(statSync(join(dir, "data", "signing-key.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "data", "market.db")).mode & 0o777).toBe(0o600);
  });

  test("after step 1, Google sign-in is live but pages keep redirecting to /setup until the super admin signs in", async () => {
    const host = new URL(base).host;
    const r = await fetch(`${base}/v1/setup`, {
      method: "POST", headers: { origin: base, host, "content-type": "application/json" },
      body: JSON.stringify({ settings: { MARKET_NAME: "Boot", PUBLIC_ORIGIN: base, ...GOOGLE }, admin: { handle: "root", password: PASSWORD } }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toStartWith("__Host-setup_claim=");
    const login = await fetch(`${base}/auth/google/login?next=%2Fsetup`, { redirect: "manual" });
    expect(login.status).toBe(302);
    expect(new URL(login.headers.get("location")!).searchParams.get("redirect_uri")).toBe(`${base}/api/auth/callback/google`);
    expect((await fetch(`${base}/`, { redirect: "manual" })).status).toBe(302);
    expect((await (await fetch(`${base}/v1/setup/status`)).json()).setUp).toBe(false);
    const cb = await fetch(`${base}/api/auth/callback/google?code=x&state=y`, { redirect: "manual" }); // routed to auth, not the web app
    expect(cb.status).toBe(400);
    expect((await cb.json()).error.code).toBe("bad_state");
  });
});
