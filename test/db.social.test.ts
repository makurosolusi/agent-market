import { expect, test } from "bun:test";
import {
  addComment, createReport, downloadStats, editComment, getAgent, hasHired, listComments, listOpenReports,
  listPublicHirers, listReviews, pruneDownloadSeen, recordDownload, recordHire, resolveReport, setCommentHidden,
  setReviewHidden, setShowHiresPublic, upsertReview, listPending,
} from "../src/db/index.ts";
import { agent, freshDb, publishListed, user } from "./db.fixture.ts";

function setup() {
  const db = freshDb();
  const author = user(db, "acme");
  const a = agent(db, author.id, "demo");
  publishListed(db, a);
  return { db, author, a };
}

test("downloads: same install id twice a day = 1 install, 2 fetches; next day counts again", () => {
  const { db, a } = setup();
  const p = { agentId: a.id, version: "1.0.0", installId: "install-123" };
  expect(recordDownload(db, { ...p, day: "2026-07-01" })).toBe(true);
  expect(recordDownload(db, { ...p, day: "2026-07-01" })).toBe(false);
  expect(recordDownload(db, { agentId: a.id, version: "1.0.0", day: "2026-07-01" })).toBe(false); // anonymous fetch
  const row = db.query("SELECT installs, fetches FROM downloads_daily").get() as { installs: number; fetches: number };
  expect(row).toEqual({ installs: 1, fetches: 3 });
  expect(recordDownload(db, { ...p, day: "2026-07-02" })).toBe(true);
  expect(getAgent(db, "acme", "demo")!.downloadsTotal).toBe(2);
  expect(downloadStats(db, a.id).total).toBe(2);
});

test("download_seen stores only a hash (never the raw id) and is pruned after 30 days", () => {
  const { db, a } = setup();
  recordDownload(db, { agentId: a.id, version: "1.0.0", installId: "raw-install-id", day: "2026-05-01" });
  recordDownload(db, { agentId: a.id, version: "1.0.0", installId: "other", day: "2026-07-01" });
  const rows = db.query("SELECT install_hash FROM download_seen").all() as { install_hash: string }[];
  expect(rows.map((r) => r.install_hash).join()).not.toContain("raw-install-id");
  expect(rows[0]!.install_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(pruneDownloadSeen(db, new Date("2026-07-02T00:00:00Z"))).toBe(1);
  expect(db.query("SELECT count(*) AS n FROM download_seen").get()).toEqual({ n: 1 });
});

test("hirers: only opted-in users are named; default hidden; toggle works", () => {
  const { db, a } = setup();
  const shown = user(db, "shown");
  const hidden = user(db, "hidden");
  recordHire(db, { userId: shown.id, agentId: a.id, version: "1.0.0" });
  recordHire(db, { userId: hidden.id, agentId: a.id, version: "1.0.0" });
  expect(listPublicHirers(db, a.id).items).toHaveLength(0);
  setShowHiresPublic(db, shown.id, true);
  expect(listPublicHirers(db, a.id).items.map((h) => h.handle)).toEqual(["shown"]);
  expect(hasHired(db, hidden.id, a.id)).toBe(true); // still recorded, just not public
  setShowHiresPublic(db, shown.id, false);
  expect(listPublicHirers(db, a.id).items).toHaveLength(0);
});

test("hirers pagination caps limit and walks all pages", () => {
  const { db, a } = setup();
  for (let i = 0; i < 5; i++) {
    const u = user(db, `h${i}`);
    setShowHiresPublic(db, u.id, true);
    recordHire(db, { userId: u.id, agentId: a.id, version: "1.0.0" });
  }
  const seen: number[] = [];
  let cursor: string | null = null;
  do {
    const page = listPublicHirers(db, a.id, { limit: 2, cursor });
    seen.push(...page.items.map((h) => h.userId));
    cursor = page.nextCursor;
  } while (cursor);
  expect(new Set(seen).size).toBe(5);
});

test("reviews: one per user, rating avg/count follow edits and hidden reviews, hired badge", () => {
  const { db, a } = setup();
  const u1 = user(db, "r1");
  const u2 = user(db, "r2");
  recordHire(db, { userId: u1.id, agentId: a.id, version: "1.0.0" });
  upsertReview(db, { agentId: a.id, userId: u1.id, rating: 5, body: "great" });
  upsertReview(db, { agentId: a.id, userId: u2.id, rating: 2 });
  upsertReview(db, { agentId: a.id, userId: u2.id, rating: 3, body: "ok" }); // edit, not a second row
  let got = getAgent(db, "acme", "demo")!;
  expect(got.ratingCount).toBe(2);
  expect(got.ratingAvg).toBe(4);
  const list = listReviews(db, a.id).items;
  expect(list.map((r) => [r.handle, r.hired])).toEqual([["r2", false], ["r1", true]]);
  setReviewHidden(db, list[0]!.id, true);
  got = getAgent(db, "acme", "demo")!;
  expect([got.ratingCount, got.ratingAvg]).toEqual([1, 5]);
  expect(() => upsertReview(db, { agentId: a.id, userId: u1.id, rating: 6 })).toThrow(RangeError);
  expect(() => upsertReview(db, { agentId: a.id, userId: u1.id, rating: 3, body: "x".repeat(2001) })).toThrow(RangeError);
});

test("comments: one reply level, length limit, edit only by owner, hidden ones disappear", () => {
  const { db, a } = setup();
  const u = user(db, "c1");
  const other = user(db, "c2");
  const top = addComment(db, { agentId: a.id, userId: u.id, body: "hello" });
  const reply = addComment(db, { agentId: a.id, userId: other.id, body: "hi", parentId: top });
  expect(() => addComment(db, { agentId: a.id, userId: u.id, body: "deep", parentId: reply })).toThrow(/one level/);
  expect(() => addComment(db, { agentId: a.id, userId: u.id, body: "x".repeat(2001) })).toThrow(RangeError);
  expect(editComment(db, top, other.id, "hijack")).toBe(false);
  expect(editComment(db, top, u.id, "edited")).toBe(true);
  expect(listComments(db, a.id).items.map((c) => [c.body, c.parentId])).toEqual([["hi", top], ["edited", null]]);
  setCommentHidden(db, reply, true);
  expect(listComments(db, a.id).items).toHaveLength(1);
});

test("reports: dedupe per reporter, 3 distinct reporters auto-unlist and queue a review", () => {
  const { db, a } = setup();
  const rs = [user(db, "p1"), user(db, "p2"), user(db, "p3")];
  const file = (u: { id: number }) => createReport(db, { targetKind: "agent", targetId: a.id, reporterId: u.id, reason: "spam" });
  expect(file(rs[0]!).autoUnlisted).toBe(false);
  expect(file(rs[0]!).id).toBeNull(); // same reporter again
  expect(file(rs[1]!).autoUnlisted).toBe(false);
  expect(getAgent(db, "acme", "demo")!.status).toBe("listed");
  expect(file(rs[2]!).autoUnlisted).toBe(true);
  expect(getAgent(db, "acme", "demo")!.status).toBe("unlisted");
  expect(listPending(db).items.map((q) => q.reason)).toEqual([`reports:agent:${a.id}`]);
  const open = listOpenReports(db).items;
  expect(open).toHaveLength(3);
  resolveReport(db, open[0]!.id, rs[0]!.id, "dismissed");
  expect(listOpenReports(db).items).toHaveLength(2);
  expect(() => resolveReport(db, open[0]!.id, rs[0]!.id, "actioned")).toThrow();
  expect(() => createReport(db, { targetKind: "agent", targetId: a.id, reporterId: rs[0]!.id, reason: "nope" as never })).toThrow(RangeError);
});
