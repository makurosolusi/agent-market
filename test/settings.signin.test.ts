import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "../src/auth/auth.crypto.ts";
import { issueToken } from "../src/auth/api.token.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { listModerationLog, openDb, setRole, sqliteAuthStore } from "../src/db/index.ts";
import { getSetting } from "../src/settings/settings.store.ts";
import { handleSetup, type SetupDeps } from "../src/settings/setup.api.ts";
import { loadOrCreateSigner } from "../src/signing/key.store.ts";
import { startMarket } from "./api.fixture.ts";
import { setSettings } from "../src/settings/settings.store.ts";

// test-only values
const HOST = "market.local:3000";
const ORIGIN = `http://${HOST}`;
const SECRET = "gsecret-test-only-123";
let d: SetupDeps;
const bearer: Record<string, string> = {};

const put = (who: string, settings: Record<string, string>) =>
  handleSetup(new Request(`${ORIGIN}/v1/admin/settings`, { method: "PUT", headers: { host: HOST, origin: ORIGIN, "content-type": "application/json", authorization: bearer[who]! }, body: JSON.stringify({ settings }) }), "127.0.0.1", d).then((r) => r!);

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "market-signin-"));
  const db = openDb(join(dir, "market.db"));
  setSettings(db, { PUBLIC_ORIGIN: ORIGIN });
  d = { db, env: {}, store: sqliteAuthStore(db), signer: await loadOrCreateSigner({}, join(dir, "key.json")), setupToken: "", fetch: async () => Response.json({}), limiter: tokenBucket(100, 60_000), ipSalt: () => "s", now: Date.now, onChange: () => {} };
  for (const [i, [h, role]] of ([["adm", "admin"], ["root", "super_admin"]] as const).entries()) {
    const u = d.store.upsertUser({ githubId: 900 + i, handle: h, displayName: h, avatarUrl: null });
    setRole(db, u.id, role);
    bearer[h] = `Bearer ${issueToken(d.store, u.id, "t", ["publish"], Date.now()).token}`;
  }
});

describe("sign-in settings are super_admin only", () => {
  test("an admin gets 403 on every sign-in key and nothing is stored", async () => {
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_LOGIN", "LOCAL_LOGIN", "PUBLIC_ORIGIN"]) {
      const value = key === "PUBLIC_ORIGIN" ? "https://evil.example" : key === "GITHUB_LOGIN" ? "on" : key === "LOCAL_LOGIN" ? "off" : "abc";
      const r = await put("adm", { BUILDER_MODEL: "m1", [key]: value });
      expect(r.status).toBe(403);
      expect((await r.json()).error.field).toBe(key);
    }
    expect(getSetting(d.db, "GOOGLE_CLIENT_ID")).toBeNull();
    expect(getSetting(d.db, "PUBLIC_ORIGIN")).toBe(ORIGIN);
    expect(getSetting(d.db, "BUILDER_MODEL")).toBeNull(); // the whole patch is refused
  });

  test("an admin may change the other settings", async () => {
    expect((await put("adm", { BUILDER_MODEL: "m2" })).status).toBe(200);
    expect(getSetting(d.db, "BUILDER_MODEL")).toBe("m2");
  });

  test("a super_admin may change sign-in settings; the audit row names keys and never a secret value", async () => {
    const r = await put("root", { GOOGLE_CLIENT_ID: "cid.apps", GOOGLE_CLIENT_SECRET: SECRET });
    expect(r.status).toBe(200);
    expect(JSON.stringify(await r.json())).not.toContain(SECRET);
    const rows = listModerationLog(d.db).items.filter((e) => e.action === "setting.change");
    expect(rows.map((e) => e.reason)).toEqual(["GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET", "BUILDER_MODEL"]);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
  });

  test("a super_admin may change PUBLIC_ORIGIN and it is audited", async () => {
    expect((await put("root", { PUBLIC_ORIGIN: ORIGIN })).status).toBe(200);
    expect(listModerationLog(d.db).items[0]!.reason).toBe("PUBLIC_ORIGIN");
  });
});

describe("GET /v1/status", () => {
  test("reports maintenance publicly", async () => {
    const m = await startMarket();
    try {
      expect(await (await m.get("/v1/status")).json()).toEqual({ maintenance: false });
      setSettings(m.db, { MAINTENANCE: "on" });
      const on = await (await m.get("/v1/status")).json();
      expect(on.maintenance).toBe(true);
      expect(typeof on.message).toBe("string");
    } finally {
      m.stop();
    }
  });
});

// Last: it writes a setting.change audit row the tests above count.
describe("fixing a wrong PUBLIC_ORIGIN from the address the admin is on", () => {
  const OTHER = "https://other.test";
  // A session cookie (not a Bearer token, which is CSRF-exempt) so the Origin check applies.
  let rootCookie = "";
  const sessionCookie = () => {
    if (rootCookie) return rootCookie;
    const sid = "sess-root-test-only";
    d.store.createSession({ idHash: sha256Hex(sid), userId: d.store.upsertUser({ githubId: 901, handle: "root", displayName: "root", avatarUrl: null }).id, expiresAt: Date.now() + 60_000, createdAt: Date.now() });
    return (rootCookie = `__Host-session=${sid}`);
  };
  const from = (settings: Record<string, string>, origin = OTHER) =>
    handleSetup(new Request(`${OTHER}/v1/admin/settings`, { method: "PUT", headers: { host: "other.test", "x-forwarded-proto": "https", origin, "content-type": "application/json", cookie: sessionCookie() }, body: JSON.stringify({ settings }) }), "127.0.0.1", d).then((r) => r!);
  test("only PUBLIC_ORIGIN is accepted when the Origin is the request's own address", async () => {
    expect((await from({ PUBLIC_ORIGIN: OTHER, BUILDER_MODEL: "m9" })).status).toBe(403);
    expect(getSetting(d.db, "PUBLIC_ORIGIN")).toBe(ORIGIN);
    expect((await from({ PUBLIC_ORIGIN: "https://evil.example" }, "https://evil.example")).status).toBe(403); // Origin is not where it was sent
    expect((await from({ PUBLIC_ORIGIN: OTHER })).status).toBe(200);
    expect(getSetting(d.db, "PUBLIC_ORIGIN")).toBe(OTHER);
    setSettings(d.db, { PUBLIC_ORIGIN: ORIGIN });
  });
  test("a normal save from the saved origin works even when the proxy drops X-Forwarded-Proto", async () => {
    const put = (settings: Record<string, string>, origin: string) =>
      handleSetup(new Request(`${ORIGIN.replace("https:", "http:")}/v1/admin/settings`, { method: "PUT", headers: { origin, "content-type": "application/json", cookie: sessionCookie() }, body: JSON.stringify({ settings }) }), "127.0.0.1", d).then((r) => r!);
    expect((await put({ BUILDER_MODEL: "m8" }, ORIGIN)).status).toBe(200);
    expect((await put({ BUILDER_MODEL: "m7" }, "https://evil.example")).status).toBe(403);
  });
  test("a proxy without X-Forwarded-Proto gets a clear error, and a malformed forwarded host is not a 500", async () => {
    const r = await handleSetup(new Request(`http://other.test/v1/admin/settings`, { method: "PUT", headers: { host: "other.test", origin: OTHER, "content-type": "application/json", cookie: sessionCookie() }, body: JSON.stringify({ settings: { PUBLIC_ORIGIN: OTHER } }) }), "127.0.0.1", d);
    expect(r!.status).toBe(400);
    expect((await r!.json()).error.code).toBe("proxy_proto");
    const bad = await handleSetup(new Request(`${OTHER}/v1/admin/settings`, { method: "PUT", headers: { "x-forwarded-host": "a b", origin: OTHER, "content-type": "application/json", cookie: sessionCookie() }, body: JSON.stringify({ settings: { PUBLIC_ORIGIN: OTHER } }) }), "127.0.0.1", d);
    expect(bad!.status).toBe(200); // falls back to the URL origin, which is the Origin sent
    setSettings(d.db, { PUBLIC_ORIGIN: ORIGIN });
  });
});
