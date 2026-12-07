import { afterAll, beforeAll, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { setRole } from "../src/db/index.ts";
import { bundleFileUrl, bundleListUrl } from "../src/web/lib/bundle.text.ts";
import { startMarket, type Market } from "./api.fixture.ts";
import { bundle, publish, shooter } from "./bundle.fixture.ts";
import { user } from "./db.fixture.ts";

let m: Market;
const tok: Record<string, string> = {};
const base = "/v1/admin/agents/alice/shooter/versions/1.0.0/files";
const as = (who?: string) => (path: string) => m.get(path, who ? { headers: { authorization: `Bearer ${tok[who]}` } } : undefined);

beforeAll(async () => {
  m = await startMarket();
  for (const [h, role] of [["adm", "admin"], ["joe", "user"]] as const) {
    const u = user(m.db, h);
    setRole(m.db, u.id, role);
    tok[h] = issueToken(m.store, u.id, "t", ["publish"], Date.now()).token;
  }
  await publish(m.db, m.signer, shooter(m.db), "1.0.0", bundle(), { requireReview: true }); // stays queued: hidden from the public routes
});
afterAll(() => m.stop());

test("an admin reads the file list and bodies of a queued version, uncacheable", async () => {
  expect((await m.get("/v1/agents/alice/shooter/versions/1.0.0/files/scripts/shot.mjs")).status).toBe(404); // public route hides it
  const list = await as("adm")(base);
  expect(list.status).toBe(200);
  expect(list.headers.get("cache-control")).toContain("no-store");
  expect(((await list.json()) as { files: { path: string }[] }).files.map((f) => f.path)).toEqual(["SKILL.md", "scripts/shot.mjs"]);
  const r = await as("adm")(`${base}/scripts/shot.mjs`);
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect(await r.text()).toBe("export const shot = (u) => u;\n");
});

test("anonymous callers get 401 and a normal user 403", async () => {
  for (const p of [base, `${base}/scripts/shot.mjs`]) {
    expect((await as()(p)).status).toBe(401);
    expect((await as("joe")(p)).status).toBe(403);
  }
});

test("traversal, unknown files and unknown versions answer 404 for an admin", async () => {
  for (const p of [`${base}/../SKILL.md`, `${base}/%2e%2e/%2e%2e/etc/passwd`, `${base}/scripts%2F..%2FSKILL.md`, `${base}/none.md`, "/v1/admin/agents/alice/shooter/versions/9.9.9/files/SKILL.md"]) {
    expect([p, (await as("adm")(p)).status]).toEqual([p, 404]);
  }
});

test("the queue viewer builds admin URLs; the detail page keeps the public ones", () => {
  expect(bundleFileUrl("alice/shooter", "1.0.0", "scripts/shot.mjs", true)).toBe(`${base}/scripts/shot.mjs`);
  expect(bundleListUrl("alice/shooter", "1.0.0", true)).toBe(base);
  expect(bundleFileUrl("alice/shooter", "1.0.0", "SKILL.md")).toBe("/v1/agents/alice/shooter/versions/1.0.0/files/SKILL.md");
});
