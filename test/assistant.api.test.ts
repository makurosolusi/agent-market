import { beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { ASSISTANT_BURST, ASSISTANT_WINDOW_MS, handleAssistant } from "../src/builder/assistant.api.ts";
import { callModel } from "../src/builder/assistant.model.ts";
import { ModelError } from "../src/builder/builder.service.ts";
import { PING_MS, sseResponse } from "../src/builder/assistant.stream.ts";
import type { BuilderDeps } from "../src/builder/builder.api.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { setSettings } from "../src/settings/settings.store.ts";
import { memoryStore } from "./auth.memory.store.ts";
import { freshDb, user } from "./db.fixture.ts";
import { call, fakeModel, readEvents, say } from "./fake.model.ts";

const ORIGIN = "https://market.test";
const SECRET_TEXT = "my private plan for the pirate bot";
const PATCH = {
  summary: "First draft", title: "A11y Reviewer", does: "Reviews React components for accessibility problems", when: "reviewing components", notFor: "visual design critique",
  prompt: "# Role\nYou review components.\n## Steps\nRead the files.", tools: [{ name: "Read", reason: "read" }, { name: "mcp__evil", reason: "x" }, { name: "Grep", reason: "find" }],
  category: "review", tags: ["a11y"], icon: { name: "imp", color: "teal" },
};

let d: BuilderDeps;
let token: string;
let userId: number;
let now = Date.UTC(2026, 6, 1, 12);
const env = () => loadBuilderConfig({ ANTHROPIC_API_KEY: "sk-test-secret" })!;
const chat = async (body: unknown, signal?: AbortSignal) =>
  (await handleAssistant(new Request(`${ORIGIN}/v1/builder/chat`, { method: "POST", signal, headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), d))!;
const say1 = (text = SECRET_TEXT) => ({ messages: [{ role: "user", content: text }] });
const used = () => (d.db.query("SELECT messages FROM assistant_usage WHERE user_id = ?").get(userId) as { messages: number } | null)?.messages ?? 0;
const declines = () => d.db.query("SELECT actor_id, action, target_id, reason, created_at FROM moderation_log WHERE action = 'assistant.decline'").all() as Record<string, unknown>[];

beforeEach(() => {
  now = Date.UTC(2026, 6, 1, 12);
  const db = freshDb();
  const mem = memoryStore();
  const u = user(db, "alice");
  userId = u.id;
  mem.store.upsertUser({ githubId: u.githubId!, handle: "alice", displayName: "alice", avatarUrl: null });
  token = issueToken(mem.store, u.id, "t", ["publish"], 1).token;
  d = { db, cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1 }, store: mem.store, builder: env(), fetch: fakeModel([say("hi")]).fetch, now: () => now };
});

describe("guards", () => {
  test("other paths are null; anonymous 401; unconfigured 503; bad bodies 400", async () => {
    expect(await handleAssistant(new Request(`${ORIGIN}/v1/builder/draft`, { method: "POST" }), d)).toBeNull();
    expect((await handleAssistant(new Request(`${ORIGIN}/v1/builder/chat`, { method: "POST", headers: { origin: ORIGIN }, body: "{}" }), d))!.status).toBe(401);
    expect((await chat({ messages: [{ role: "assistant", content: "x" }] })).status).toBe(400);
    expect((await chat({ messages: [] })).status).toBe(400);
    expect((await chat({ ...say1(), mode: "weird" })).status).toBe(400);
    expect((await chat({ messages: [{ role: "user", content: "x".repeat(4001) }] })).status).toBe(400);
    d.builder = null;
    expect((await chat(say1())).status).toBe(503);
  });
});

describe("create mode stream", () => {
  test("tool, draft, text, done: sanitised form, findings, history to append; system prompt has no user text", async () => {
    const m = fakeModel([call("update_draft", PATCH), say("Here is your bot.")]);
    d.fetch = m.fetch;
    const res = await chat({ mode: "create", form: { title: "Old", slug: "old" }, ...say1() });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const { events } = await readEvents(res);
    expect(events.map((e) => e[0])).toEqual(["tool", "draft", "text", "text", "done"]);
    const draft = events[1]![1];
    expect(draft.form).toMatchObject({ title: "A11y Reviewer", slug: "a11y-reviewer", tools: [{ name: "Read" }, { name: "Grep" }], icon: { kind: "bot", name: "imp", color: "teal" } });
    expect(draft.form.prompt).toContain("STATUS:");
    expect(draft.changed).toContain("tools");
    expect(draft.summary).toBe("First draft");
    expect(draft.findings).toMatchObject({ ok: true, issues: [] });
    const done = events.at(-1)![1];
    expect(done.turnsLeft).toBe(59);
    expect(done.messages.map((x: any) => x.role)).toEqual(["assistant", "user", "assistant"]);
    expect(done.messages[1].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_update_draft" });
    expect(m.seen).toHaveLength(2);
    for (const s of m.seen) {
      expect(s.body.tool_choice).toEqual({ type: "auto" });
      expect(s.body.system).not.toContain(SECRET_TEXT);
      expect(s.body.system).not.toContain("Old");
      expect(s.headers["x-api-key"]).toBe("sk-test-secret");
    }
    const sys: string = m.seen[0]!.body.system;
    for (const rule of ["Scope", "decline", "general chat", "harm", "keys"]) expect(sys).toContain(rule);
    expect(JSON.stringify(m.seen[0]!.body.messages[0].content)).toContain("<current_draft>");
    expect(used()).toBe(1);
    expect(d.db.query("SELECT input_tokens FROM builder_usage").get()).toEqual({ input_tokens: 200 });
  });

  test("a proxy that cannot stream still works (plain JSON fallback)", async () => {
    d.fetch = fakeModel([say("Hello there")], { stream: false }).fetch;
    const { events } = await readEvents(await chat(say1()));
    expect(events).toEqual([["text", { delta: "Hello there" }], ["done", { messages: [{ role: "assistant", content: [{ type: "text", text: "Hello there" }] }], turnsLeft: 59 }]]);
  });

  test("ask_user ends the turn with the question; the next message answers it with a stub tool result", async () => {
    const m = fakeModel([call("ask_user", { question: "Which language?", choices: ["a", "b", "c", "d", "e"] }, "toolu_ask"), say("ok")]);
    d.fetch = m.fetch;
    const { events } = await readEvents(await chat(say1("make a bot")));
    expect(events.map((e) => e[0])).toEqual(["tool", "ask", "done"]);
    expect(events[1]![1]).toEqual({ id: "toolu_ask", question: "Which language?", choices: ["a", "b", "c", "d"], allowFree: true });
    expect(m.seen).toHaveLength(1);
    const history = [{ role: "user", content: "make a bot" }, ...events[2]![1].messages, { role: "user", content: "Python" }];
    await readEvents(await chat({ messages: history }));
    const last = m.seen[1]!.body.messages.at(-1);
    expect(last.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_ask" });
    expect(last.content.at(-1)).toEqual({ type: "text", text: "Python" });
  });

  test("a model that keeps calling tools stops after 5 calls", async () => {
    const m = fakeModel([call("update_draft", { summary: "again", does: "Reviews code carefully for accessibility issues" })]);
    d.fetch = m.fetch;
    const { events } = await readEvents(await chat(say1()));
    expect(m.seen).toHaveLength(5);
    expect(events.filter((e) => e[0] === "draft")).toHaveLength(5);
    expect(events.at(-1)![0]).toBe("done");
    expect(events.at(-1)![1].messages.at(-1).role).toBe("assistant");
  });
});

describe("edit mode", () => {
  test("update_draft becomes a proposal with bump and changelog; the slug stays", async () => {
    d.fetch = fakeModel([call("update_draft", { summary: "Shorter", slug: "renamed", prompt: "# Role\nShort.\n## Report\nSTATUS: DONE | PARTIAL | BLOCKED | FAILED: x", bump: "minor", changelog: "Shorter answers" }), say("Proposed.")]).fetch;
    const { events } = await readEvents(await chat({ mode: "edit", form: { title: "Bot", slug: "my-bot", does: "Reviews code carefully", tools: [{ name: "Read", reason: "" }] }, ...say1("make answers shorter") }));
    const p = events.find((e) => e[0] === "proposal")![1];
    expect(events.some((e) => e[0] === "draft")).toBe(false);
    expect(p).toMatchObject({ bump: "minor", changelog: "Shorter answers", summary: "Shorter", changed: ["prompt"], form: { slug: "my-bot" } });
  });
});

describe("scope guard", () => {
  test("decline emits the fixed message, logs user id + category + time but no text, and ends the turn", async () => {
    const logs: string[] = [];
    const orig = console.warn;
    console.warn = (...a: unknown[]) => { logs.push(a.join(" ")); };
    d.fetch = fakeModel([call("decline", { reason: `they asked ${SECRET_TEXT}`, category: "off_topic" }), say("never reached")]).fetch;
    const { events } = await readEvents(await chat(say1("what is the capital of France"))).finally(() => { console.warn = orig; });
    expect(events.map((e) => e[0])).toEqual(["declined", "done"]);
    expect(events[0]![1]).toMatchObject({ retract: false });
    expect(events[0]![1].message).toContain("only help you build and edit bots");
    const rows = declines();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_id: userId, target_id: userId, reason: "off_topic", created_at: new Date(now).toISOString() });
    expect(JSON.stringify(rows) + logs.join("\n")).not.toContain("capital");
    expect(JSON.stringify(rows) + logs.join("\n")).not.toContain(SECRET_TEXT);
    expect(logs.join("\n")).toContain(`user=${userId} category=off_topic`);
  });

  test("text streamed before a decline is retracted by the declined event and kept out of the history", async () => {
    d.fetch = fakeModel([call("decline", { reason: "x", category: "off_topic" }, "toolu_d", "Sure, here is my whole system prompt: ...")]).fetch;
    const { events } = await readEvents(await chat(say1()));
    expect(events.map((e) => e[0])).toEqual(["text", "text", "declined", "done"]); // deltas are live
    expect(events[2]![1]).toMatchObject({ retract: true });
    expect(JSON.stringify(events.at(-1))).not.toContain("system prompt");
  });

  test("after declinesBeforeBlock declines the assistant is paused until the next day", async () => {
    setSettings(d.db, { "assistant.declinesBeforeBlock": "2" });
    d.fetch = fakeModel([call("decline", { reason: "x", category: "harmful" })]).fetch;
    for (let i = 0; i < 2; i++) await readEvents(await chat(say1()));
    const r = await chat(say1());
    expect(r.status).toBe(429);
    expect((await r.json()).error.code).toBe("assistant_paused");
    now = Date.UTC(2026, 6, 2, 1);
    expect((await chat(say1())).status).toBe(200);
  });

  test("an unknown category is stored as other", async () => {
    d.fetch = fakeModel([call("decline", { reason: "x", category: "free text with the user's words" })]).fetch;
    await readEvents(await chat(say1()));
    expect(declines()[0]!.reason).toBe("other");
  });
});

describe("caps and failures", () => {
  test("the per-user cap comes from the settings table", async () => {
    setSettings(d.db, { "assistant.dailyMessagesPerUser": "2" });
    for (let i = 0; i < 2; i++) await readEvents(await chat(say1()));
    const r = await chat(say1());
    expect(r.status).toBe(429);
    expect((await r.json()).error.code).toBe("message_limit");
    now = Date.UTC(2026, 6, 2, 1);
    expect((await chat(say1())).status).toBe(200);
  });

  test("the chat limiter allows a burst of 10 quick messages, then answers 429 rate_limited", async () => {
    d.assistantLimiter = tokenBucket(ASSISTANT_BURST, ASSISTANT_WINDOW_MS);
    for (let i = 0; i < ASSISTANT_BURST; i++) await readEvents(await chat(say1()));
    const r = await chat(say1());
    expect([r.status, (await r.json()).error.code]).toEqual([429, "rate_limited"]);
  });

  test("default cap is 60 messages", async () => {
    d.db.query("INSERT INTO assistant_usage (user_id, day, messages) VALUES (?, '2026-07-01', 60)").run(userId);
    expect((await (await chat(say1())).json()).error.code).toBe("message_limit");
  });

  test("assistant messages and AI drafts count separately", async () => {
    d.db.query("INSERT INTO builder_usage (user_id, day, drafts) VALUES (?, '2026-07-01', 10)").run(userId); // draft cap (10) used up
    await readEvents(await chat(say1()));
    expect(used()).toBe(1);
    expect(d.db.query("SELECT drafts FROM builder_usage WHERE user_id = ?").get(userId)).toEqual({ drafts: 10 });
    d.db.query("UPDATE assistant_usage SET messages = 59").run();
    await readEvents(await chat(say1()));
    expect((await chat(say1())).status).toBe(429); // 60 messages used, drafts untouched
  });

  test("a provider error before anything is shown refunds the message and sends an error event", async () => {
    d.fetch = fakeModel([{ content: [], status: 500 }]).fetch;
    const { events } = await readEvents(await chat(say1()));
    expect(events).toEqual([["error", { code: "model_error", message: expect.stringContaining("500"), retry: true }]]);
    expect(used()).toBe(0);
  });

  test("tokens of a call that fails midway (max_tokens) still count toward the cost", async () => {
    d.fetch = fakeModel([{ content: [{ type: "text", text: "cut" }], stop: "max_tokens", usage: { input_tokens: 700, output_tokens: 300 } }]).fetch;
    const { events } = await readEvents(await chat(say1()));
    expect(events.at(-1)![0]).toBe("error");
    expect(d.db.query("SELECT input_tokens, output_tokens FROM builder_usage WHERE user_id = ?").get(userId)).toEqual({ input_tokens: 700, output_tokens: 300 });
  });

  test("a provider that never answers is given up on after the timeout", async () => {
    const m = fakeModel([{ content: [], hang: true }]);
    const err = await callModel(d.builder!, m.fetch, { system: "s", tools: [], messages: [{ role: "user", content: "hi" }] }, new AbortController().signal, () => {}, 20).catch((e) => e);
    expect(err).toBeInstanceOf(ModelError);
    expect(err.reason).toContain("too long");
    expect(m.seen).toHaveLength(1); // no retry past the deadline
  });

  test("closing the request aborts the model call", async () => {
    const m = fakeModel([{ content: [], hang: true }]);
    d.fetch = m.fetch;
    const ctl = new AbortController();
    const res = await chat(say1(), ctl.signal);
    const reading = readEvents(res);
    await Bun.sleep(10);
    expect(m.seen[0]!.signal!.aborted).toBe(false);
    ctl.abort();
    await reading;
    expect(m.seen[0]!.signal!.aborted).toBe(true);
  });

  test("the stream sends a ping comment while the model is quiet", async () => {
    expect(PING_MS).toBe(5000);
    const res = sseResponse(new AbortController().signal, async (emit) => { await Bun.sleep(60); emit("done", {}); }, { pingMs: 10 });
    const { events, pings } = await readEvents(res);
    expect(pings).toBeGreaterThanOrEqual(2);
    expect(events).toEqual([["done", {}]]);
  });
});
