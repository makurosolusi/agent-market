import { describe, expect, test } from "bun:test";
import { requestOrigin, toPublicOrigin } from "../src/auth/request.origin.ts";
import { handleAuth, type AuthDeps } from "../src/auth/auth.routes.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { originMismatch } from "../src/web/lib/setup.client.ts";
import { memoryStore } from "./auth.memory.store.ts";

// test-only values
const PUBLIC = "https://agent-market.test";
const cfg = { origin: PUBLIC, githubClientId: "gid", githubClientSecret: "gsec", githubLogin: true, googleClientId: "cid", googleClientSecret: "csec", sessionTtlMs: 60_000 };
const d = { cfg, store: memoryStore(), fetch: async () => Response.json({}), limiter: tokenBucket(100, 60_000), ipSalt: () => "s", now: Date.now } as unknown as AuthDeps;
const call = (url: string, headers: Record<string, string> = {}) => handleAuth(new Request(url, { headers }), "1.1.1.1", d).then((r) => r!);

describe("request origin", () => {
  test("uses Host and X-Forwarded-Proto behind a proxy", () => {
    expect(requestOrigin(new Request("http://127.0.0.1:3000/x", { headers: { host: "agent-market.test", "x-forwarded-proto": "https" } }))).toBe(PUBLIC);
  });
  test("a scheme-only difference (proxy without X-Forwarded-Proto) does not redirect, so no loop", () => {
    expect(toPublicOrigin(new Request("http://agent-market.test/auth/google/login", { headers: { host: "agent-market.test" } }), cfg)).toBeNull();
  });
});

describe("login starts on PUBLIC_ORIGIN", () => {
  for (const p of ["google", "github"]) {
    test(`${p}: another host is redirected to the same path on PUBLIC_ORIGIN, next kept`, async () => {
      const r = await call(`http://localhost:3000/auth/${p}/login?next=%2Fadmin`, { host: "localhost:3000" });
      expect(r.status).toBe(302);
      expect(r.headers.get("location")).toBe(`${PUBLIC}/auth/${p}/login?next=%2Fadmin&_po=1`);
      expect(r.headers.get("set-cookie")).toBeNull();
    });
    test(`${p}: on PUBLIC_ORIGIN (forwarded proto) it goes to the provider and sets the cookie`, async () => {
      const r = await call(`http://127.0.0.1:3000/auth/${p}/login`, { host: "agent-market.test", "x-forwarded-proto": "https" });
      expect(r.status).toBe(302);
      expect(r.headers.get("location")).not.toStartWith(PUBLIC);
      expect(r.headers.get("set-cookie")).toContain("__Host-oauth_tx=");
    });
  }
});

describe("proxy edge cases", () => {
  test("a Host-rewriting proxy gets one redirect, then normal login (no loop)", async () => {
    const h = { host: "127.0.0.1:3000" };
    const r1 = await call("http://127.0.0.1:3000/auth/google/login?next=%2Fadmin", h);
    expect(r1.status).toBe(302);
    const loc = r1.headers.get("location")!;
    expect(loc).toStartWith(`${PUBLIC}/auth/google/login`);
    expect(loc).toContain("_po=1");
    const r2 = await call(loc.replace(PUBLIC, "http://127.0.0.1:3000"), h);
    expect(r2.headers.get("set-cookie")).toContain("__Host-oauth_tx=");
  });
  test("a malformed X-Forwarded-Host falls back instead of throwing", async () => {
    expect(requestOrigin(new Request("http://127.0.0.1:3000/x", { headers: { "x-forwarded-host": "a b" } }))).toBe("http://127.0.0.1:3000");
    expect((await call(`${PUBLIC}/api/auth/callback/google?code=c&state=s`, { "x-forwarded-host": "a b", accept: "text/html" })).status).toBe(400);
  });
});

describe("bad_state", () => {
  const url = `${PUBLIC}/api/auth/callback/google?code=c&state=s`;
  test("a browser navigation gets a page with a way back", async () => {
    const r = await call(url, { accept: "text/html,application/xhtml+xml" });
    expect(r.status).toBe(400);
    expect(r.headers.get("content-type")).toContain("text/html");
    const html = await r.text();
    expect(html).toContain("Sign-in expired or was started on another address. Try again.");
    expect(html).toContain(`href="${PUBLIC}/login"`);
  });
  test("API clients keep the JSON error", async () => {
    const r = await call(url, { accept: "application/json" });
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("bad_state");
  });
});

describe("Public URL notice", () => {
  test("shows only when the browser origin differs from the saved one", () => {
    expect(originMismatch("http://localhost:3000", "https://agent-market.test")).toBe("https://agent-market.test");
    expect(originMismatch("https://agent-market.test/", "https://agent-market.test")).toBeNull();
    expect(originMismatch(undefined, "https://agent-market.test")).toBeNull();
  });
});
