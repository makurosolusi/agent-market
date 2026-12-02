import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueToken } from "../src/auth/api.token.ts";
import { handleAuth } from "../src/auth/auth.routes.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { generateDraft } from "../src/builder/builder.service.ts";
import { getUserByHandle, openDb, sqliteAuthStore } from "../src/db/index.ts";
import { withFirstGithubAdmin } from "../src/settings/local.admin.ts";
import { handleSetup, type SetupDeps } from "../src/settings/setup.api.ts";
import { claimLinkAtStart, claimValid } from "../src/settings/setup.claim.ts";
import { effectiveEnv, getSetting, setSettings, settingsView } from "../src/settings/settings.store.ts";
import { loadOrCreateSigner } from "../src/signing/key.store.ts";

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

const SETUP = {
  settings: { MARKET_NAME: "Team Market", PUBLIC_ORIGIN: `${ORIGIN}/`, ANTHROPIC_API_KEY: AI_KEY, BUILDER_BASE_URL: "https://proxy.test/", BUILDER_AUTH_HEADER: "bearer", BUILDER_MODEL: "my-model", GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: GH_SECRET },
  admin: { handle: "boss", password: PASSWORD },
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

  test("saves settings once, never echoes secrets, signs the admin in; then 409", async () => {
    const { d, changes } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", SETUP, { "x-setup-token": TOKEN }), REMOTE, d))!;
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).not.toContain(AI_KEY);
    expect(text).not.toContain(GH_SECRET);
    expect(JSON.parse(text)).toMatchObject({
      values: { MARKET_NAME: "Team Market", PUBLIC_ORIGIN: ORIGIN, BUILDER_BASE_URL: "https://proxy.test", BUILDER_AUTH_HEADER: "bearer" },
      secrets: { ANTHROPIC_API_KEY: true, GITHUB_CLIENT_SECRET: true },
    });
    expect(changes()).toBe(1);
    const status = await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json();
    expect(status).toMatchObject({ setUp: true, canSetUp: false, githubSignIn: false, localSignIn: true });
    expect(status.signingKey.fingerprint).toMatch(/^([0-9a-f]{4}:){7}[0-9a-f]{4}$/);

    const cookie = cookieOf(r);
    const view = (await handleSetup(req("GET", "/v1/admin/settings", undefined, { cookie }), LOCAL, d))!;
    expect(view.status).toBe(200);
    expect(await view.text()).not.toContain(AI_KEY);
    expect((await handleSetup(req("POST", "/v1/setup", SETUP), LOCAL, d))!.status).toBe(409);
  });

  test("without Google sign-in a local admin is required: setup without either is refused and nothing is saved", async () => {
    const { d } = await deps();
    const { admin: _, ...noAdmin } = SETUP;
    const r = (await handleSetup(req("POST", "/v1/setup", noAdmin), LOCAL, d))!;
    expect(r.status).toBe(400);
    expect((await r.json()).error.field).toBe("GOOGLE_CLIENT_ID");
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ setUp: false });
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

describe("local admin and the settings page", () => {
  let d: SetupDeps;
  let cookie = "";
  beforeAll(async () => {
    d = (await deps()).d;
    cookie = cookieOf((await handleSetup(req("POST", "/v1/setup", SETUP), LOCAL, d))!);
  });

  test("password sign-in: right password gets a session, wrong one 401", async () => {
    expect((await handleSetup(req("POST", "/auth/local/login", { handle: "BOSS", password: PASSWORD }), REMOTE, d))!.status).toBe(204);
    expect((await handleSetup(req("POST", "/auth/local/login", { handle: "boss", password: "nope-nope-nope" }), REMOTE, d))!.status).toBe(401);
  });

  test("settings page is admin-only", async () => {
    expect((await handleSetup(req("GET", "/v1/admin/settings"), LOCAL, d))!.status).toBe(401);
    const u = d.store.upsertUser({ githubId: 77, handle: "pleb", displayName: "pleb", avatarUrl: null });
    const bearer = `Bearer ${issueToken(d.store, u.id, "t", ["publish"], Date.now()).token}`;
    expect((await handleSetup(req("GET", "/v1/admin/settings", undefined, { authorization: bearer }), LOCAL, d))!.status).toBe(403);
    expect((await handleSetup(req("PUT", "/v1/admin/settings", { settings: { BUILDER_MODEL: "x" } }, { authorization: bearer }), LOCAL, d))!.status).toBe(403);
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

describe("Google setup and the super-admin claim", () => {
  const GOOGLE = { GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "g-secret-test-only" };
  const googleSetup = { settings: { MARKET_NAME: "Team Market", PUBLIC_ORIGIN: ORIGIN, ...GOOGLE } };

  test("Google without a local admin: settings saved, no session, a one-time claim cookie; only its hash is stored", async () => {
    const { d } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", googleSetup), LOCAL, d))!;
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).not.toContain(GOOGLE.GOOGLE_CLIENT_SECRET);
    expect(JSON.parse(text)).toMatchObject({ values: { GOOGLE_CLIENT_ID: GOOGLE.GOOGLE_CLIENT_ID }, secrets: { GOOGLE_CLIENT_SECRET: true } });
    const set = r.headers.getSetCookie();
    expect(set.some((c) => c.startsWith("__Host-session="))).toBe(false);
    const claim = set.find((c) => c.startsWith("__Host-setup_claim="))!;
    expect(claim).toContain("HttpOnly");
    expect(claim).toContain("Max-Age=86400");
    const token = claim.split(";")[0]!.split("=")[1]!;
    const stored = getSetting(d.db, "SUPER_ADMIN_CLAIM")!;
    expect(stored).not.toContain(token);
    expect(claimValid(d.db, token, Date.now())).toBe(true);
    expect(claimValid(d.db, "x".repeat(43), Date.now())).toBe(false);
    expect(claimValid(d.db, token, Date.now() + 86_400_001)).toBe(false); // 24 h
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, d))!.json()).toMatchObject({ setUp: true, googleSignIn: true, localSignIn: false });
  });

  test("the local password option creates the admin as super_admin", async () => {
    const { d } = await deps();
    const r = (await handleSetup(req("POST", "/v1/setup", { ...googleSetup, admin: SETUP.admin }), LOCAL, d))!;
    expect(r.status).toBe(200);
    expect(getUserByHandle(d.db, "boss")!.role).toBe("super_admin");
    expect(getSetting(d.db, "SUPER_ADMIN_CLAIM")).toBeNull();
  });

  test("LOCAL_LOGIN: off on a fresh Google install, on when local accounts exist, and the setting wins", async () => {
    const login = (dd: SetupDeps) => handleSetup(req("POST", "/auth/local/login", { handle: "boss", password: PASSWORD }), REMOTE, dd).then((r) => r!);
    const g = (await deps()).d;
    await handleSetup(req("POST", "/v1/setup", googleSetup), LOCAL, g);
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, g))!.json()).toMatchObject({ localSignIn: false });
    expect((await login(g)).status).toBe(403);
    const l = (await deps()).d;
    await handleSetup(req("POST", "/v1/setup", { ...googleSetup, admin: SETUP.admin }), LOCAL, l);
    expect((await login(l)).status).toBe(204);
    setSettings(l.db, { LOCAL_LOGIN: "off" });
    expect((await login(l)).status).toBe(403);
    expect(await (await handleSetup(req("GET", "/v1/setup/status"), LOCAL, l))!.json()).toMatchObject({ localSignIn: false });
  });

  test("console claim link at start: only when set up with Google and no active super_admin; it replaces the old claim", async () => {
    const { d } = await deps();
    expect(claimLinkAtStart(d.db, d.env, Date.now())).toBeNull(); // not set up
    await handleSetup(req("POST", "/v1/setup", googleSetup), LOCAL, d);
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
    // Only the port and a temp DB location; no key, origin, GitHub or AI settings.
    proc = Bun.spawn(["bun", join(import.meta.dir, "../src/server.ts")], {
      env: { PATH: Bun.env.PATH, NODE_ENV: "production", PORT: String(port), MARKET_DB_PATH: join(dir, "data", "market.db") },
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

  test("after the wizard, pages are served instead of redirected", async () => {
    const host = new URL(base).host;
    const r = await fetch(`${base}/v1/setup`, {
      method: "POST", headers: { origin: base, host, "content-type": "application/json" },
      body: JSON.stringify({ settings: { MARKET_NAME: "Boot", PUBLIC_ORIGIN: base }, admin: { handle: "root", password: PASSWORD } }),
    });
    expect(r.status).toBe(200);
    expect((await fetch(`${base}/`, { redirect: "manual" })).status).toBe(200);
    expect((await (await fetch(`${base}/.well-known/agent-market.json`)).json()).name).toBe("Boot");
  });
});
