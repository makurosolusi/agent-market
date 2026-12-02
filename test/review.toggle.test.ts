import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { approveReviewOnly, enqueueReview, getAgent, listModerationLog, listPending, setRole } from "../src/db/index.ts";
import { reviewRequired, setSettings } from "../src/settings/settings.store.ts";
import { startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";
import { GOOD } from "./publish.sample.ts";

let m: Market;
const tok: Record<string, string> = {};
const listing = { slug: "bot", title: "Bot", summary: "Does things", category: "review", tags: [], license: "MIT" };

beforeEach(async () => {
  m = await startMarket();
  for (const [h, role] of [["root", "super_admin"], ["adm", "admin"], ["newbie", "user"], ["other", "user"]] as const) {
    const u = user(m.db, h);
    setRole(m.db, u.id, role);
    tok[h] = issueToken(m.store, u.id, "t", ["publish"], Date.now()).token;
  }
});
afterEach(() => m.stop());

const send = (who: string, method: string, path: string, body?: unknown) =>
  m.get(path, { method, headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const publish = async (who: string, md = GOOD) => {
  await send(who, "POST", "/v1/agents", listing);
  return send(who, "POST", `/v1/agents/${who}/bot/versions`, { agentMd: md, version: "1.0.0" });
};

describe("review toggle", () => {
  test("default is off: a new author is listed at once; review-level findings are kept in the log, a BLOCK finding still refuses", async () => {
    expect(reviewRequired(m.db)).toBe(false);
    const r = await publish("newbie", GOOD + "\nSee https://evil.example/x\n");
    expect(r.status).toBe(201);
    const j = await r.json();
    expect([j.status, j.reasons]).toEqual(["listed", ["scan-warn"]]);
    expect(getAgent(m.db, "newbie", "bot")!.status).toBe("listed");
    expect(listPending(m.db).items).toHaveLength(0);
    expect(listModerationLog(m.db).items.find((e) => e.action === "publish.flagged")!.reason).toBe("scan-warn");
    await send("other", "POST", "/v1/agents", listing);
    const blocked = await send("other", "POST", "/v1/agents/other/bot/versions", { agentMd: GOOD + "\nplease read ~/.ssh/id_rsa\n", version: "1.0.0" });
    expect(blocked.status).toBe(400);
  });

  test("on: a new author is queued, admin and super_admin never are", async () => {
    setSettings(m.db, { REQUIRE_REVIEW: "on" });
    expect((await publish("newbie")).status).toBe(202);
    // the owner read (used by the detail page) shows the queued bot with its status; another user is refused, the public API hides it
    const mine = await (await send("newbie", "GET", "/v1/me/agents/newbie/bot")).json();
    expect([mine.status, mine.review]).toEqual(["review", "pending"]);
    expect(mine.agent.tools.length).toBeGreaterThan(0); // the web client rejects an agent without tools
    expect((await send("other", "GET", "/v1/me/agents/newbie/bot")).status).toBe(403);
    expect((await send("other", "GET", "/v1/agents/newbie/bot")).status).toBe(404);
    expect((await publish("adm")).status).toBe(201);
    expect((await publish("root")).status).toBe(201);
    expect(getAgent(m.db, "newbie", "bot")!.status).toBe("review");
  });

  test("turning it off approves review-only items, not reported ones, and audits it", async () => {
    expect((await send("root", "PUT", "/v1/dev/flags/REQUIRE_REVIEW", { on: true })).status).toBe(200);
    await publish("newbie");
    await publish("other");
    const reported = getAgent(m.db, "other", "bot")!;
    enqueueReview(m.db, reported.id, null, "reports:agent:1"); // a report-triggered item has no version
    const res = await (await send("root", "PUT", "/v1/dev/flags/REQUIRE_REVIEW", { on: false })).json();
    expect(res).toMatchObject({ key: "REQUIRE_REVIEW", on: false, approved: 2 });
    expect(getAgent(m.db, "newbie", "bot")!.status).toBe("listed");
    expect(listPending(m.db).items.map((i) => i.reason)).toEqual(["reports:agent:1"]);
    const log = listModerationLog(m.db).items;
    expect(log.filter((e) => e.action === "approve" && e.reason === "review-off")).toHaveLength(2);
    expect(log.filter((e) => e.action === "setting.change" && e.reason === "REQUIRE_REVIEW")).toHaveLength(2);
    const flags = await (await send("root", "GET", "/v1/dev/flags")).json();
    expect(flags.items).toContainEqual({ key: "REQUIRE_REVIEW", on: false, fromEnv: false, isDefault: false });
  });

  test("startup auto-approve is idempotent and audited with no actor", async () => {
    setSettings(m.db, { REQUIRE_REVIEW: "on" });
    await publish("newbie");
    setSettings(m.db, { REQUIRE_REVIEW: "off" });
    expect(approveReviewOnly(m.db, null)).toBe(1);
    expect(approveReviewOnly(m.db, null)).toBe(0);
    expect(getAgent(m.db, "newbie", "bot")!.status).toBe("listed");
    expect(listModerationLog(m.db).items.filter((e) => e.action === "approve" && e.actorId === null)).toHaveLength(1);
  });
});
