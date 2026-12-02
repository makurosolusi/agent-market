import { afterAll, beforeAll, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { blocked } from "../src/auth/auth.signin.ts";
import { startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";

let m: Market;
let token = "";
beforeAll(async () => {
  m = await startMarket();
  const u = user(m.db, "ann");
  token = issueToken(m.store, u.id, "t", ["publish"], Date.now()).token;
});
afterAll(() => m.stop());

test("anonymous public reads keep the short public cache + ETag; signed-in reads are private, no-store", async () => {
  for (const path of ["/v1/featured", "/v1/categories", "/v1/agents"]) {
    const anon = await m.get(path);
    expect(anon.headers.get("cache-control")).toBe("public, max-age=60");
    expect(anon.headers.get("etag")).toBeTruthy();
    expect(anon.headers.get("vary")).toContain("Cookie");
    const signed = await m.get(path, { headers: { authorization: `Bearer ${token}` } });
    expect(signed.headers.get("cache-control")).toBe("private, no-store");
  }
});

test("an invalid credential is treated as anonymous (still cacheable, no leak of private data)", async () => {
  const r = await m.get("/v1/featured", { headers: { authorization: "Bearer nope" } });
  expect(r.headers.get("cache-control")).toBe("public, max-age=60");
});

test("/v1/session answers 200 either way: { user: null } signed out, the user signed in", async () => {
  const anon = await m.get("/v1/session");
  expect(anon.status).toBe(200);
  expect(await anon.json()).toEqual({ user: null });
  const me = await m.get("/v1/session", { headers: { authorization: `Bearer ${token}` } });
  expect(((await me.json()) as { user: { handle: string } }).user.handle).toBe("ann");
  expect(me.headers.get("cache-control")).toBe("private, no-store");
});

test("the banned refusal page shows the (escaped) ban reason when there is one", async () => {
  const u = { bannedAt: 1, banReason: "spam <b>bots</b>", deactivatedAt: null } as never;
  const html = await blocked(u, [])!.text();
  expect(html).toContain("Reason: spam &#60;b&#62;bots&#60;/b&#62;");
  expect(await blocked({ bannedAt: 1, deactivatedAt: null } as never, [])!.text()).not.toContain("Reason");
});
