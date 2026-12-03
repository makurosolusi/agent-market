import { afterAll, beforeAll, expect, test } from "bun:test";
import { parsePackDetail, parsePackList } from "../src/contract/contract.pack.validate.ts";
import { archive, pack, packWorld, yank, type PackWorld } from "./packs.fixture.ts";

let w: PackWorld;
const ids = async (path = "/v1/packs") => parsePackList(await (await w.m.get(path)).json()).items.map((i) => i.id);
const downloads = () => (w.m.db.query("SELECT downloads_total AS n FROM packs WHERE slug = 'team'").get() as { n: number }).n;

beforeAll(async () => {
  w = await packWorld();
  expect((await w.call("ann", "POST", "/v1/packs", pack({ slug: "team" }))).status).toBe(201);
  expect((await w.call("bob", "POST", "/v1/packs", pack({ slug: "solo", name: "Solo 100%", members: [{ id: "bob/other", version: "1.0.0" }] }))).status).toBe(201);
});
afterAll(() => w.m.stop());

test("list is paginated, searchable (LIKE chars escaped) and parses against the contract", async () => {
  expect(await ids()).toEqual(expect.arrayContaining(["ann/team", "bob/solo"]));
  const first = parsePackList(await (await w.m.get("/v1/packs?limit=1&sort=updated")).json());
  expect(first.items).toHaveLength(1);
  expect(first.nextCursor).not.toBeNull();
  const second = parsePackList(await (await w.m.get(`/v1/packs?limit=1&sort=updated&cursor=${first.nextCursor}`)).json());
  expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
  expect(await ids("/v1/packs?q=solo")).toEqual(["bob/solo"]);
  expect(await ids("/v1/packs?q=100%25")).toEqual(["bob/solo"]);
  expect(await ids("/v1/packs?q=%25")).toEqual(["bob/solo"]);
  expect((await w.m.get("/v1/packs?sort=nope")).status).toBe(400);
  expect((await w.m.get("/v1/packs?cursor=zzz")).status).toBe(400);
});

test("detail lists members with status and tools; archived stays ok-to-hire, withdrawn hides the pack from the list", async () => {
  const d = parsePackDetail(await (await w.m.get("/v1/packs/ann/team")).json());
  expect(d.memberList.map((m) => [m.id, m.status])).toEqual([["ann/a1", "ok"], ["bob/other", "ok"]]);
  expect(d.tools).toEqual(expect.arrayContaining(["Read", "Grep"]));
  expect(d.rules).toBe("Be kind.");
  archive(w.m, "other");
  expect(parsePackDetail(await (await w.m.get("/v1/packs/ann/team")).json()).memberList[1]!.status).toBe("archived");
  expect(await ids()).toContain("ann/team");
  yank(w.m, "other");
  expect(await ids()).toEqual([]);
  expect(parsePackDetail(await (await w.m.get("/v1/packs/ann/team")).json()).memberList[1]!.status).toBe("withdrawn");
  const mine = (await (await w.call("ann", "GET", "/v1/me/packs")).json()) as { items: { id: string; withdrawn: boolean }[] };
  expect(mine.items).toEqual([expect.objectContaining({ id: "ann/team", withdrawn: true })]);
  // a new version with a fixed roster lists again
  expect((await w.call("ann", "POST", "/v1/packs", pack({ slug: "team", version: "1.1.0", members: [{ id: "ann/a1", version: "1.0.0" }] }))).status).toBe(200);
  expect(await ids()).toEqual(["ann/team"]);
});

test("manifest download is deduped per install id and day; a 304 does not count", async () => {
  const before = downloads();
  const r1 = await w.call(null, "GET", "/v1/packs/ann/team/versions/1.0.0");
  expect(r1.status).toBe(200);
  expect(downloads()).toBe(before + 1);
  await w.call(null, "GET", "/v1/packs/ann/team/versions/1.0.0");
  expect(downloads()).toBe(before + 1);
  const r3 = await w.m.get("/v1/packs/ann/team/versions/1.0.0", { headers: { "x-install-id": "other-inst", "if-none-match": r1.headers.get("etag")! } });
  expect(r3.status).toBe(304);
  expect(downloads()).toBe(before + 1);
  await w.m.get("/v1/packs/ann/team/versions/1.0.0", { headers: { "x-install-id": "other-inst" } });
  expect(downloads()).toBe(before + 2);
});

test("PATCH: author only, status and listing; unlisted is out of the list but served; removed is 404; signed-in reads are private", async () => {
  expect((await w.call("bob", "PATCH", "/v1/packs/ann/team", { status: "unlisted" })).status).toBe(403);
  expect((await w.call("ann", "PATCH", "/v1/packs/ann/team", { status: "bogus" })).status).toBe(400);
  expect((await w.call("ann", "PATCH", "/v1/packs/ann/team", { status: "unlisted", category: "testing", tags: ["a"] })).status).toBe(204);
  expect(await ids()).toEqual([]);
  const d = await w.call("ann", "GET", "/v1/packs/ann/team");
  expect(d.status).toBe(200);
  expect(d.headers.get("cache-control")).toBe("private, no-store");
  expect(parsePackDetail(await d.json()).category).toBe("testing");
  expect((await w.call("ann", "PATCH", "/v1/packs/ann/team", { status: "removed" })).status).toBe(204);
  for (const p of ["/v1/packs/ann/team", "/v1/packs/ann/team/versions/1.0.0"]) expect((await w.m.get(p)).status).toBe(404);
  expect((await w.call("ann", "PATCH", "/v1/packs/ann/team", { status: "listed" })).status).toBe(404);
  expect(((await (await w.call("ann", "GET", "/v1/me/packs")).json()) as { items: unknown[] }).items).toEqual([]);
  expect((await w.m.get("/v1/me/packs")).status).toBe(401);
});
