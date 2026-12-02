import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueToken } from "../src/auth/api.token.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { getAgent, openDb, setRole, sqliteAuthStore } from "../src/db/index.ts";
import { setSettings } from "../src/settings/settings.store.ts";
import { handlePublish } from "../src/publish/publish.api.ts";
import { handleSetup, type SetupDeps } from "../src/settings/setup.api.ts";
import { loadOrCreateSigner } from "../src/signing/key.store.ts";
import { GOOD } from "./publish.sample.ts";

// test-only values
const HOST = "market.local:3000";
const ORIGIN = `http://${HOST}`;
const LOCAL = "127.0.0.1";
const ADMIN_PW = "admin password 123";
const AUTHOR_PW = "author password 456";

let d: SetupDeps;
let adminCookie = "";

const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { host: HOST, origin: ORIGIN, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const cookieOf = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;
const setup = (r: Request) => handleSetup(r, LOCAL, d).then((x) => x!);

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "market-local-"));
  const db = openDb(join(dir, "market.db"));
  d = {
    db, env: {}, store: sqliteAuthStore(db), signer: await loadOrCreateSigner({}, join(dir, "key.json")), setupToken: "",
    fetch: async () => Response.json({}), limiter: tokenBucket(100, 60_000), ipSalt: () => "s", now: Date.now, onChange: () => {},
  };
  // An install made by an older wizard: a local password super admin (new installs only get Google, see setup.wizard.test.ts).
  const boss = d.store.upsertUser({ githubId: -1, handle: "boss", displayName: "boss", avatarUrl: null });
  setRole(db, boss.id, "super_admin");
  setSettings(db, { PUBLIC_ORIGIN: ORIGIN, SETUP_DONE: "1", LOCAL_ADMIN_USER_ID: String(boss.id), LOCAL_ADMIN_PASSWORD_HASH: await Bun.password.hash(ADMIN_PW) });
  adminCookie = cookieOf(await setup(req("POST", "/auth/local/login", { handle: "boss", password: ADMIN_PW })));
});

describe("local author accounts", () => {
  test("only an admin can create accounts; handle and password are validated; duplicates 409", async () => {
    expect((await setup(req("POST", "/v1/admin/users", { handle: "ann", password: AUTHOR_PW }))).status).toBe(401);
    const bad = await setup(req("POST", "/v1/admin/users", { handle: "ann", password: "short" }, { cookie: adminCookie }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.field).toBe("password");
    expect((await setup(req("POST", "/v1/admin/users", { handle: "ann", password: AUTHOR_PW }, { cookie: adminCookie }))).status).toBe(201);
    expect((await setup(req("POST", "/v1/admin/users", { handle: "ANN", password: AUTHOR_PW }, { cookie: adminCookie }))).status).toBe(409);
  });

  test("the password is stored hashed, never in clear", () => {
    const row = d.db.query("SELECT hash FROM local_passwords").all() as { hash: string }[];
    expect(row.length).toBe(1);
    expect(row[0]!.hash).not.toContain(AUTHOR_PW);
    expect(row[0]!.hash).toStartWith("$argon2");
  });

  test("a non-admin cannot create accounts", async () => {
    const login = await setup(req("POST", "/auth/local/login", { handle: "ann", password: AUTHOR_PW }));
    expect(login.status).toBe(204);
    expect((await setup(req("POST", "/v1/admin/users", { handle: "eve", password: AUTHOR_PW }, { cookie: cookieOf(login) }))).status).toBe(403);
  });

  test("sign-in: right password works, wrong password and unknown handle give 401", async () => {
    expect((await setup(req("POST", "/auth/local/login", { handle: "Ann", password: AUTHOR_PW }))).status).toBe(204);
    expect((await setup(req("POST", "/auth/local/login", { handle: "ann", password: "wrong wrong wrong" }))).status).toBe(401);
    expect((await setup(req("POST", "/auth/local/login", { handle: "nobody", password: AUTHOR_PW }))).status).toBe(401);
    expect((await setup(req("POST", "/auth/local/login", { handle: "boss", password: ADMIN_PW }))).status).toBe(204); // the legacy local admin still works
  });

  test("a local author publishes with a session cookie and with an API token", async () => {
    const cookie = cookieOf(await setup(req("POST", "/auth/local/login", { handle: "ann", password: AUTHOR_PW })));
    setSettings(d.db, { REQUIRE_REVIEW: "on" });
    const pd = { db: d.db, signer: d.signer, cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1000 }, store: d.store, now: Date.now };
    const send = (path: string, body: unknown, headers: Record<string, string>) => handlePublish(req("POST", path, body, headers), pd).then((x) => x!);
    const listing = { slug: "code-reviewer", title: "Code Reviewer", summary: "Reviews diffs", category: "review", tags: ["review"], license: "MIT" };
    expect((await send("/v1/agents", listing, { cookie })).status).toBe(201);

    const ann = d.store.getUser(getAgent(d.db, "ann", "code-reviewer")!.authorId)!;
    const bearer = `Bearer ${issueToken(d.store, ann.id, "cli", ["publish"], Date.now()).token}`;
    const v = await send("/v1/agents/ann/code-reviewer/versions", { agentMd: GOOD, version: "1.0.0", changelog: "c" }, { authorization: bearer });
    expect(v.status).toBe(202); // a new author's first versions wait for review
  });
});
