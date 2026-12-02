import { expect, test } from "bun:test";
import {
  approveQueueItem, clampLimit, CursorError, getAgent, getIndex, getVersion, listAgents, listPending, listVersions,
  publishVersion, rejectQueueItem, revokeAgent, setAgentStatus, updateListing, yankVersion,
} from "../src/db/index.ts";
import { agent, freshDb, publishListed, user, version } from "./db.fixture.ts";

test("version body is immutable: UPDATE on body throws, DELETE throws, yank fields may change", () => {
  const db = freshDb();
  const u = user(db, "acme");
  const a = agent(db, u.id, "demo");
  publishListed(db, a);
  expect(() => db.run("UPDATE agent_versions SET body = 'evil'")).toThrow(/immutable/);
  expect(() => db.run("UPDATE agent_versions SET tools = '[\"Bash\"]'")).toThrow(/immutable/);
  expect(() => db.run("DELETE FROM agent_versions")).toThrow(/immutable/);
  yankVersion(db, { agentId: a.id, version: "1.0.0", actorId: u.id, reason: "bad" });
  expect(getVersion(db, a.id, "1.0.0")!.yankReason).toBe("bad");
});

test("D10: an author's first 3 publishes are queued, the 4th is listed directly", () => {
  const db = freshDb();
  const u = user(db, "newbie");
  const a = agent(db, u.id, "one");
  for (let i = 1; i <= 3; i++) {
    const r = publishVersion(db, version(a.id, `1.0.${i}`));
    expect(r.queued).toBe(true);
    expect(r.reasons).toContain("first-publishes");
  }
  expect(getAgent(db, "newbie", "one")!.status).toBe("review");
  expect(listVersions(db, a.id).items).toHaveLength(0); // hidden until approved
  const r4 = publishVersion(db, version(a.id, "1.0.4"));
  expect(r4.queued).toBe(true); // agent is still in review, so even the 4th waits
  // approve everything pending -> agent listed, latest = last approved
  for (const q of listPending(db).items) approveQueueItem(db, q.id, u.id);
  const got = getAgent(db, "newbie", "one")!;
  expect(got.status).toBe("listed");
  expect(got.latestVersion).toBe("1.0.4");
  const direct = publishVersion(db, version(a.id, "1.0.5"));
  expect(direct.queued).toBe(false);
  expect(getAgent(db, "newbie", "one")!.latestVersion).toBe("1.0.5");
});

test("caller review reasons (e.g. scan warn) queue even for a trusted author; reject keeps it hidden", () => {
  const db = freshDb();
  const u = user(db, "pro");
  const a = agent(db, u.id, "tool");
  publishListed(db, a);
  const r = publishVersion(db, version(a.id, "2.0.0", { reviewReasons: ["scan-warn"] }));
  expect(r.queued).toBe(true);
  expect(getAgent(db, "pro", "tool")!.latestVersion).toBe("1.0.0");
  const q = listPending(db).items[0]!;
  expect(q.reason).toBe("scan-warn");
  rejectQueueItem(db, q.id, u.id, "nope");
  expect(getVersion(db, a.id, "2.0.0")).toBeNull();
  expect(getVersion(db, a.id, "2.0.0", true)).not.toBeNull();
  expect(() => approveQueueItem(db, q.id, u.id)).toThrow(/already rejected/);
});

test("duplicate (author, slug) and duplicate version are rejected", () => {
  const db = freshDb();
  const u = user(db, "dup");
  const a = agent(db, u.id, "x");
  expect(() => agent(db, u.id, "x")).toThrow();
  publishVersion(db, version(a.id, "1.0.0"));
  expect(() => publishVersion(db, version(a.id, "1.0.0"))).toThrow();
});

test("yank appears in the next /v1/index revoked list; revokeAgent uses version null", () => {
  const db = freshDb();
  const u = user(db, "acme");
  const a = agent(db, u.id, "demo");
  publishListed(db, a);
  const before = getIndex(db);
  expect(before.revoked).toHaveLength(0);
  expect(before.changed.map((c) => c.id)).toEqual(["acme/demo"]);
  yankVersion(db, { agentId: a.id, version: "1.0.0", actorId: u.id, reason: "malicious" });
  const after = getIndex(db, before.etag);
  expect(after.revoked).toEqual([expect.objectContaining({ id: "acme/demo", version: "1.0.0", reason: "malicious" })]);
  expect(after.etag).not.toBe(before.etag);
  expect(after.changed).toHaveLength(0); // nothing changed since the etag
  revokeAgent(db, { agentId: a.id, actorId: u.id, reason: "gone" });
  expect(getIndex(db).revoked.at(-1)!.version).toBeNull();
  expect(getAgent(db, "acme", "demo")!.status).toBe("removed");
});

test("FTS search over title, summary, category, tags and handle; unlisted agents vanish", () => {
  const db = freshDb();
  const u = user(db, "searcher");
  const a = agent(db, u.id, "alpha", { title: "Accessibility Reviewer", summary: "Checks React components", category: "quality", tags: ["wcag"] });
  const b = agent(db, u.id, "beta", { title: "SQL Helper", summary: "Writes queries", category: "data", tags: ["sql"] });
  publishListed(db, a);
  publishListed(db, b);
  const ids = (q: string) => listAgents(db, { q }).items.map((x) => x.slug);
  expect(ids("accessib")).toEqual(["alpha"]); // prefix on title
  expect(ids("react")).toEqual(["alpha"]); // summary
  expect(ids("wcag")).toEqual(["alpha"]); // tag
  expect(ids("data")).toEqual(["beta"]); // category
  expect(ids("searcher").sort()).toEqual(["alpha", "beta"]); // handle
  expect(ids('"; DROP TABLE agents --')).toEqual([]); // hostile input is quoted, not an FTS syntax error
  updateListing(db, b.id, { title: "Database Wizard" });
  expect(ids("wizard")).toEqual(["beta"]);
  setAgentStatus(db, a.id, "unlisted");
  expect(ids("accessib")).toEqual([]);
});

test("cursor pagination: limit capped at 50, stable across pages for every sort", () => {
  const db = freshDb();
  const u = user(db, "bulk");
  for (let i = 0; i < 7; i++) {
    const a = agent(db, u.id, `a${i}`, { category: i % 2 ? "x" : "y" });
    publishListed(db, a);
    db.query("UPDATE agents SET downloads_total = ?, rating_avg = ? WHERE id = ?").run(i % 3, i % 2, a.id); // ties on purpose
  }
  expect(clampLimit(1000)).toBe(50);
  expect(clampLimit(0)).toBe(1);
  expect(clampLimit(undefined)).toBe(24);
  for (const sort of ["downloads", "updated", "rating"] as const) {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = listAgents(db, { sort, limit: 3, cursor });
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map((x) => x.slug));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  }
  expect(listAgents(db, { category: "x" }).items).toHaveLength(3);
  expect(listAgents(db, { tag: "react", limit: 500 }).items).toHaveLength(7);
  expect(() => listAgents(db, { cursor: "garbage" })).toThrow(CursorError);
});

test("version list is paginated newest first with a default page of 20", () => {
  const db = freshDb();
  const u = user(db, "v");
  const a = agent(db, u.id, "many");
  for (let i = 0; i < 25; i++) publishVersion(db, version(a.id, `1.0.${i}`));
  for (const q of listPending(db, { limit: 50 }).items) approveQueueItem(db, q.id, u.id);
  const p1 = listVersions(db, a.id);
  expect(p1.items).toHaveLength(20);
  expect(p1.items[0]!.version).toBe("1.0.24");
  expect(listVersions(db, a.id, { cursor: p1.nextCursor }).items).toHaveLength(5);
});
