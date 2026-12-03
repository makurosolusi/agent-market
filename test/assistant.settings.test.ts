import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { listModerationLog, logModeration, setRole } from "../src/db/index.ts";
import { ASSISTANT_DEFAULTS, parseAssistantPatch, readAssistantSettings } from "../src/settings/assistant.settings.ts";
import { setSettings } from "../src/settings/settings.store.ts";
import { startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";

describe("assistant settings", () => {
  test("defaults, stored values, and unreadable stored values falling back", async () => {
    const m = await startMarket();
    try {
      expect(readAssistantSettings(m.db)).toEqual({ dailyMessagesPerUser: 60, divisionBotsNeedApproval: true, declinesBeforeBlock: 5 });
      setSettings(m.db, { "assistant.dailyMessagesPerUser": "12", "assistant.divisionBotsNeedApproval": "off", "assistant.declinesBeforeBlock": "junk" });
      expect(readAssistantSettings(m.db)).toEqual({ dailyMessagesPerUser: 12, divisionBotsNeedApproval: false, declinesBeforeBlock: 5 });
    } finally { m.stop(); }
  });

  test("validation: whole numbers in range, a boolean switch, no unknown keys", () => {
    expect(parseAssistantPatch({ dailyMessagesPerUser: 30, divisionBotsNeedApproval: false })).toEqual({ ok: true, values: { "assistant.dailyMessagesPerUser": "30", "assistant.divisionBotsNeedApproval": "off" } });
    for (const bad of [{ dailyMessagesPerUser: 0 }, { dailyMessagesPerUser: 1.5 }, { dailyMessagesPerUser: "x" }, { declinesBeforeBlock: 101 }, { divisionBotsNeedApproval: "on" }, { other: 1 }, null, []]) {
      expect(parseAssistantPatch(bad).ok).toBe(false);
    }
    expect(ASSISTANT_DEFAULTS.dailyMessagesPerUser).toBe(60);
  });
});

describe("/v1/dev/flags/assistant", () => {
  let m: Market;
  const tok: Record<string, string> = {};
  beforeEach(async () => {
    m = await startMarket();
    for (const [h, role] of [["root", "super_admin"], ["adm", "admin"]] as const) {
      const u = user(m.db, h);
      setRole(m.db, u.id, role);
      tok[h] = issueToken(m.store, u.id, "t", ["publish"], Date.now()).token;
    }
  });
  afterEach(() => m.stop());
  const send = (who: string, method: string, body?: unknown) =>
    m.get("/v1/dev/flags/assistant", { method, headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

  test("super admin reads defaults, saves a partial change (audited with key and value) and reads it back", async () => {
    expect(await (await send("root", "GET")).json()).toEqual({ settings: ASSISTANT_DEFAULTS, defaults: ASSISTANT_DEFAULTS, overridden: [] });
    const res = await send("root", "PUT", { settings: { dailyMessagesPerUser: 20 }, note: "cost test" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ settings: { dailyMessagesPerUser: 20, declinesBeforeBlock: 5 }, overridden: ["dailyMessagesPerUser"] });
    const row = listModerationLog(m.db).items[0]!;
    expect([row.action, row.reason]).toEqual(["setting.change", "assistant.dailyMessagesPerUser=20 (cost test)"]);
  });

  test("the moderation log hides assistant declines unless asked for; the table migration is re-runnable", () => {
    logModeration(m.db, { actorId: 1, action: "assistant.decline", targetKind: "user", targetId: 1, reason: "off_topic" });
    logModeration(m.db, { actorId: 1, action: "user.ban", targetKind: "user", targetId: 2 });
    expect(listModerationLog(m.db).items.map((e) => e.action)).toEqual(["user.ban"]);
    expect(listModerationLog(m.db, { action: "assistant.decline" }).items.map((e) => e.action)).toEqual(["assistant.decline"]);
    expect(m.db.query("SELECT COUNT(*) AS n FROM assistant_usage").get()).toEqual({ n: 0 });
  });

  test("admins read declines with ?action=; the moderation_log index exists", async () => {
    logModeration(m.db, { actorId: 1, action: "assistant.decline", targetKind: "user", targetId: 1, reason: "harmful" });
    logModeration(m.db, { actorId: 1, action: "user.ban", targetKind: "user", targetId: 2 });
    const get = async (q: string) => (await (await m.get(`/v1/admin/moderation-log${q}`, { headers: { authorization: `Bearer ${tok.adm}` } })).json()).items.map((e: { action: string }) => e.action);
    expect(await get("")).toEqual(["user.ban"]);
    expect(await get("?action=assistant.decline")).toEqual(["assistant.decline"]);
    expect(m.db.query("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'moderation_log_action'").get()).toEqual({ name: "moderation_log_action" });
  });

  test("the chat route is wired into the router (503 builder_disabled without a key, not 404)", async () => {
    const res = await m.get("/v1/builder/chat", { method: "POST", headers: { authorization: `Bearer ${tok.root}`, "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
    expect([res.status, (await res.json()).error.code]).toEqual([503, "builder_disabled"]);
  });

  test("invalid values are 400 naming the field and store nothing; admins and anonymous are refused", async () => {
    const bad = await send("root", "PUT", { settings: { declinesBeforeBlock: 0 } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.field).toBe("declinesBeforeBlock");
    expect(readAssistantSettings(m.db).declinesBeforeBlock).toBe(5);
    expect((await send("adm", "GET")).status).toBe(403);
    expect((await m.get("/v1/dev/flags/assistant")).status).toBe(401);
  });
});

describe("web: assistant settings section", () => {
  test("shows each setting with its default and a disabled Save until something changes", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { AssistantSettingsView } = await import("../src/web/pages/dev/assistant.settings.tsx");
    const html = renderToStaticMarkup(createElement(AssistantSettingsView, { view: { settings: { ...ASSISTANT_DEFAULTS, dailyMessagesPerUser: 20 }, defaults: ASSISTANT_DEFAULTS, overridden: ["dailyMessagesPerUser"] }, onSave: () => {} }));
    expect(html).toContain("assistant.dailyMessagesPerUser");
    expect(html).toContain('value="20"');
    expect(html).toContain("Default 60; allowed 1 to 10000.");
    expect(html).toContain('role="switch"');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Save assistant settings/);
    expect(html.match(/default<\/span>/g)).toHaveLength(2); // the two settings still at their default
  });
});
