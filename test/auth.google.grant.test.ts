import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authenticate } from "../src/auth/auth.guard.ts";
import { handleAuth, type AuthDeps } from "../src/auth/auth.routes.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { openDb, sqliteAuthStore } from "../src/db/index.ts";
import { stubOidc } from "./stub.oidc.ts";

// test-only values
const ORIGIN = "https://market.test";
const ann = { sub: "1001", email: "ann@example.com", name: "Ann" };

let t: number;
let s: Awaited<ReturnType<typeof stubOidc>>;
let d: AuthDeps;
let seenRedirectUris: string[];
let tokenFetches: number;
let failTokenFetch: boolean;

beforeEach(async () => {
  t = Date.now();
  seenRedirectUris = [];
  tokenFetches = 0;
  failTokenFetch = false;
  s = await stubOidc();
  const inner = s.fetch;
  const spy = async (url: string, init?: RequestInit) => {
    if (url.endsWith("/token")) {
      tokenFetches++;
      seenRedirectUris.push(new URLSearchParams(String(init?.body)).get("redirect_uri") ?? "");
      if (failTokenFetch) throw new Error("network down");
    }
    return inner(url, init);
  };
  const db = openDb(join(mkdtempSync(join(tmpdir(), "market-grant-")), "market.db"));
  d = {
    cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", googleClientId: s.clientId, googleClientSecret: s.clientSecret, sessionTtlMs: 60_000 },
    store: sqliteAuthStore(db), fetch: spy, limiter: tokenBucket(100_000, 60_000), ipSalt: () => "salt", now: () => t,
  };
});

afterEach(() => mock.restore());

const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";
const get = (path: string, cookie = "", accept = "") =>
  handleAuth(new Request(`${ORIGIN}${path}`, { headers: { cookie, accept } }), "1.1.1.1", d).then((r) => r!);
const signedIn = (r: Response) => authenticate(new Request(ORIGIN, { headers: { cookie: cookieOf(r, "__Host-session") } }), d.store, t) !== null;
const quiet = () => [spyOn(console, "warn").mockImplementation(() => {}), spyOn(console, "error").mockImplementation(() => {})] as const;

async function start(next = "/build", account = ann) {
  const login = await get(`/auth/google/login?next=${encodeURIComponent(next)}`);
  const { code, state } = s.authorize(login.headers.get("location")!, account);
  return { login, state, tx: cookieOf(login, "__Host-oauth_tx"), cb: `/api/auth/callback/google?code=${code}&state=${state}` };
}
const spoil = (tx: string) => tx.replace(/^(__Host-oauth_tx=[^.]+)\.[^.]+/, "$1.wrongverifier");

describe("callback is idempotent", () => {
  test("concurrent and later duplicates: one token call, every same-browser hit is signed in", async () => {
    const { tx, cb } = await start();
    const [a, b] = await Promise.all([get(cb, tx), get(cb, tx)]);
    t += 1000;
    const c = await get(cb, tx);
    expect(s.tokenCalls).toBe(1);
    for (const r of [a, b, c]) {
      expect(r.status).toBe(302);
      expect(r.headers.get("location")).toBe("/build");
      expect(signedIn(r)).toBe(true);
    }
  });

  test("forged or absent tx cookie with the victim's callback URL gets no session", async () => {
    const { state, tx, cb } = await start();
    const victim = await get(cb, tx);
    expect(signedIn(victim)).toBe(true);
    for (const cookie of [`__Host-oauth_tx=${state}.x.y`, `__Host-oauth_tx=${state}.x.y.z.1`, ""]) {
      const r = await get(cb, cookie, "text/html");
      expect(cookieOf(r, "__Host-session")).toBe("");
      expect(r.status).toBe(400);
    }
    expect(s.tokenCalls).toBe(1);
  });

  test("signed-in repeat goes to the user's own landing page; an anonymous repeat gets the retry page", async () => {
    const { tx, cb } = await start();
    const first = await get(cb, tx);
    const again = await get(cb, cookieOf(first, "__Host-session"), "text/html");
    expect(again.status).toBe(302);
    expect(again.headers.get("location")).toBe("/market"); // no tx cookie here: home, not the first answer's /build
    const anon = await get(cb, "", "text/html");
    expect(anon.status).toBe(400);
    expect(await anon.text()).toContain("Try again");
    expect(s.tokenCalls).toBe(1);
  });

  test("a finished callback is forgotten after its TTL", async () => {
    const { tx, cb } = await start();
    await get(cb, tx);
    t += 301_000;
    quiet();
    const r = await get(cb, tx, "text/html"); // same cookie: no longer replayed, so the (spent) code is exchanged again
    expect(r.status).toBe(400);
    expect(s.tokenCalls).toBe(2);
  });

  test("a transient exchange failure (Google unreachable) is not remembered: a retry exchanges again and signs in", async () => {
    const { tx, cb } = await start();
    failTokenFetch = true;
    quiet();
    expect((await get(cb, tx)).status).toBe(502);
    failTokenFetch = false;
    await Promise.resolve();
    const r = await get(cb, tx);
    expect(r.status).toBe(302);
    expect(signedIn(r)).toBe(true);
    expect(tokenFetches).toBe(2);
  });

  test("the memory of used callbacks is capped: the oldest state is evicted", async () => {
    const first = await start();
    await get(first.cb, first.tx);
    for (let i = 0; i < 1000; i++) {
      const n = await start("/build", { ...ann, sub: `u${i}`, email: `u${i}@example.com` });
      await get(n.cb, n.tx);
    }
    expect(s.tokenCalls).toBe(1001);
    quiet();
    await get(first.cb, first.tx, "text/html"); // evicted: not a replay, the code goes to the token endpoint again
    expect(s.tokenCalls).toBe(1002);
  }, 30_000);
});

describe("invalid_grant", () => {
  test("browser gets an HTML retry page that keeps next; one warn line without code or state", async () => {
    const { tx, cb, state } = await start();
    const [warn, err] = quiet();
    const r = await get(cb, spoil(tx), "text/html");
    const logged = warn.mock.calls.flat().join(" ");
    expect(warn.mock.calls.length).toBe(1);
    warn.mockRestore();
    err.mockRestore();
    expect(r.status).toBe(400);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(await r.text()).toContain(`href="${ORIGIN}/auth/google/login?next=%2Fbuild"`);
    expect(r.headers.getSetCookie().some((c) => c.startsWith("__Host-oauth_tx=;"))).toBe(true);
    expect(logged).toMatch(/invalid_grant \((reused|expired|mismatch)\)/);
    expect(logged).not.toContain(state);
    expect(logged).not.toContain(cb.split("code=")[1]!.split("&")[0]!);
  });

  test("API clients get JSON", async () => {
    const { tx, cb } = await start();
    quiet();
    const r = await get(cb, spoil(tx), "application/json");
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("invalid_grant");
  });

  test("a sign-in older than the code lifetime is classed expired", async () => {
    const { tx, cb } = await start();
    t += 560_000;
    const [warn] = quiet();
    await get(cb, spoil(tx));
    expect(warn.mock.calls.flat().join(" ")).toContain("(expired)");
  });
});

describe("redirect_uri and headers", () => {
  test("authorize and token exchange use the same redirect_uri, also after the _po bounce", async () => {
    const away = await handleAuth(new Request("https://other.test/auth/google/login", { headers: { host: "other.test" } }), "1.1.1.1", d);
    expect(away!.status).toBe(302);
    const bounce = new URL(away!.headers.get("location")!);
    expect(bounce.searchParams.get("_po")).toBe("1");
    const login = await get(bounce.pathname + bounce.search);
    const loc = login.headers.get("location")!;
    const { code, state } = s.authorize(loc, ann);
    const r = await get(`/api/auth/callback/google?code=${code}&state=${state}`, cookieOf(login, "__Host-oauth_tx"));
    expect(r.status).toBe(302);
    expect(seenRedirectUris).toEqual([new URL(loc).searchParams.get("redirect_uri")!]);
    expect(seenRedirectUris[0]).toBe(`${ORIGIN}/api/auth/callback/google`);
  });

  test("login, bounce and callback answers are no-store with no referrer", async () => {
    const away = await handleAuth(new Request("https://other.test/auth/google/login", { headers: { host: "other.test" } }), "1.1.1.1", d);
    const { tx, cb, login } = await start();
    for (const r of [away!, login, await get(cb, tx), await get(cb, "", "text/html")]) {
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    }
  });
});
