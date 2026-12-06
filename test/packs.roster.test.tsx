import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseRoster } from "../src/contract/contract.pack.validate.ts";
import { PACK_ROSTER_MAX, type PackDetail, type RosterEntry } from "../src/contract/contract.pack.ts";
import { MIGRATIONS } from "../src/db/db.schema.ts";
import { PackDetailView } from "../src/web/pages/pack.detail.page.tsx";
import { rosterForSave } from "../src/web/lib/packs.team.ts";
import { pack, packWorld, type PackWorld } from "./packs.fixture.ts";

const packaged = (id: string): RosterEntry => ({ name: id.split("/")[1]!, source: "packaged", listingId: id, version: "1.0.0" });
const bundled: RosterEntry = { name: "architect", source: "bundled", role: "Designs the plan", version: "0.4.0" };
const builtin: RosterEntry = { name: "Explore", source: "claude-code" };
const full = [packaged("ann/a1"), bundled, packaged("bob/other"), builtin];

describe("roster validation", () => {
  test("accepts a good roster and lower-cases packaged ids", () => {
    expect(parseRoster([{ name: "a1", source: "packaged", listingId: "ann/a1" }, bundled, builtin])).toHaveLength(3);
    expect(parseRoster([{ name: "a1", source: "packaged", listingId: "Ann/A1" }])[0]!.listingId).toBe("ann/a1");
  });
  test("rejects a bad source, a bad name, a packaged entry without a listing and more than the max", () => {
    expect(() => parseRoster([{ name: "x", source: "alien" }])).toThrow(/roster\[0\]\.source/);
    expect(() => parseRoster([{ name: "<b>", source: "bundled" }])).toThrow(/roster\[0\]\.name/);
    expect(() => parseRoster([{ name: "x".repeat(65), source: "bundled" }])).toThrow(/name/);
    expect(() => parseRoster([{ name: "x", source: "packaged" }])).toThrow(/listingId/);
    expect(() => parseRoster(Array.from({ length: PACK_ROSTER_MAX + 1 }, (_, i) => ({ name: `b${i}`, source: "bundled" })))).toThrow(/roster/);
    expect(parseRoster(Array.from({ length: PACK_ROSTER_MAX }, (_, i) => ({ name: `b${i}`, source: "bundled" })))).toHaveLength(PACK_ROSTER_MAX);
  });
});

describe("roster over the API", () => {
  let w: PackWorld;
  const post = (b: unknown) => w.call("ann", "POST", "/v1/packs", b);
  const err = async (r: Response) => (await r.json()) as { error: { code: string; message: string; field?: string } };
  beforeAll(async () => { w = await packWorld(); });
  afterAll(() => w.m.stop());

  test("a bad source or too many entries is a 400 bad_field; a packaged entry outside members is a clear 400", async () => {
    expect((await err(await post(pack({ slug: "r1", roster: [{ name: "x", source: "alien" }] })))).error.field).toBe("roster[0].source");
    const many = Array.from({ length: PACK_ROSTER_MAX + 1 }, (_, i) => ({ name: `b${i}`, source: "bundled" }));
    expect((await post(pack({ slug: "r1", roster: many }))).status).toBe(400);
    const r = await post(pack({ slug: "r1", roster: [packaged("ann/a2")] }));
    expect(r.status).toBe(400);
    const e = await err(r);
    expect(e.error.code).toBe("roster_mismatch");
    expect(e.error.message).toContain("ann/a2");
    expect((await err(await post(pack({ slug: "r1", roster: [{ ...packaged("ann/a1"), version: "2.0.0" }] })))).error.code).toBe("roster_mismatch");
    expect((await err(await post(pack({ slug: "r1", roster: [packaged("ann/a1"), packaged("ann/a1")] })))).error.code).toBe("roster_mismatch");
    expect(w.m.db.query("SELECT 1 FROM packs WHERE slug = 'r1'").get()).toBeNull();
  });

  test("the roster is stored per version, returned by detail and manifest, and counted", async () => {
    expect((await post(pack({ slug: "team", roster: full }))).status).toBe(201);
    expect((await post(pack({ slug: "team", version: "1.1.0", roster: [packaged("ann/a1"), packaged("bob/other"), builtin] }))).status).toBe(200);
    const man = (v: string) => w.m.get(`/v1/packs/ann/team/versions/${v}`).then((r) => r.json()) as Promise<{ roster?: RosterEntry[]; members: unknown[] }>;
    expect((await man("1.0.0")).roster).toEqual(full);
    expect((await man("1.1.0")).roster).toHaveLength(3);
    expect((await man("1.0.0")).members).toHaveLength(2);
    const d = (await (await w.m.get("/v1/packs/ann/team")).json()) as PackDetail;
    expect(d.roster).toHaveLength(3);
    expect(d.members).toBe(3);
    const list = (await (await w.m.get("/v1/packs")).json()) as { items: { id: string; members: number }[] };
    expect(list.items.find((i) => i.id === "ann/team")!.members).toBe(3);
  });

  test("a division without a roster has no roster field and counts its members", async () => {
    expect((await post(pack({ slug: "plain" }))).status).toBe(201);
    const d = (await (await w.m.get("/v1/packs/ann/plain")).json()) as PackDetail;
    expect("roster" in d).toBe(false);
    expect(d.members).toBe(2);
    expect("roster" in ((await (await w.m.get("/v1/packs/ann/plain/versions/1.0.0")).json()) as object)).toBe(false);
  });

  test("a member the roster leaves out still counts", async () => {
    expect((await post(pack({ slug: "partial", roster: [packaged("ann/a1"), bundled] }))).status).toBe(201);
    expect(((await (await w.m.get("/v1/packs/ann/partial")).json()) as PackDetail).members).toBe(3);
  });

  test("the migration is idempotent and stored rows are immutable", () => {
    const last = MIGRATIONS[MIGRATIONS.length - 1] as string;
    w.m.db.run(last);
    expect(() => w.m.db.run("DELETE FROM pack_roster")).toThrow(/immutable/);
  });
});

describe("division page", () => {
  const icon = { kind: "curated", name: "bot", color: "slate" } as const;
  const view = (id: string, title: string) => ({ id, version: "1.0.0", title, author: "ann", icon, tools: ["Read"], rating: { average: null, count: 0 }, status: "ok" as const });
  const base = (over: Partial<PackDetail>): PackDetail => ({
    id: "ann/rnd", author: { handle: "ann", verified: false }, name: "rnd", purpose: "Research", category: "research", tags: [], latestVersion: "1.0.0", members: 6, tools: [],
    downloads: 0, createdAt: "2026-07-11T00:00:00Z", updatedAt: "2026-07-11T00:00:00Z", rules: "", versions: [], memberList: [view("ann/analyst", "Analyst"), view("ann/critic", "Critic")], ...over,
  });
  const six: RosterEntry[] = [
    packaged("ann/analyst"), packaged("ann/critic"),
    { name: "architect", source: "bundled", role: "Designs the plan", version: "0.4.0" }, { name: "researcher", source: "bundled" }, { name: "coder", source: "bundled" },
    { name: "Explore", source: "claude-code" },
  ];

  test("Members (N) counts the roster and each kind carries its label", () => {
    const html = renderToStaticMarkup(<PackDetailView pack={base({ roster: six })} marketUrl="https://m.test" />);
    expect(html).toContain("Members (6)");
    expect(html).toContain("6 bots");
    expect(html).toContain("Analyst");
    expect(html).toContain("Designs the plan");
    expect(html.match(/Included with claude-manager/g)).toHaveLength(3);
    expect(html).toContain("needs claude-manager ≥ 0.4.0");
    expect(html.match(/needs claude-manager/g)).toHaveLength(1);
    expect(html).toContain("Built into Claude Code");
  });

  test("without a roster the page shows the packaged members only", () => {
    const html = renderToStaticMarkup(<PackDetailView pack={base({ members: 2 })} marketUrl="https://m.test" />);
    expect(html).toContain("Members (2)");
    expect(html).not.toContain("Included with claude-manager");
  });

  test("saving keeps non-packaged seats and follows the edited members", () => {
    const m = (id: string, version: string) => ({ id, title: id, author: "ann", version, versions: [version] });
    const out = rosterForSave(full, [m("bob/other", "1.2.0"), m("ann/a3", "1.0.0")])!;
    expect(out.map((e) => e.name)).toEqual(["architect", "other", "Explore", "a3"]);
    expect(out.find((e) => e.name === "other")!.version).toBe("1.2.0");
    expect(rosterForSave(undefined, [m("ann/a1", "1.0.0")])).toBeUndefined();
  });
});
