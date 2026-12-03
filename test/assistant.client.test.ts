// Runs the browser's stream client against the real POST /v1/builder/chat handler (scripted fake model, in-memory db).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { handleAssistant } from "../src/builder/assistant.api.ts";
import type { BuilderDeps } from "../src/builder/builder.api.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { setSettings } from "../src/settings/settings.store.ts";
import { streamChat, type AssistEvent } from "../src/web/lib/assistant.client.ts";
import { assistantErrorView } from "../src/web/lib/assistant.error.ts";
import { chatReducer, initChat, requestOf } from "../src/web/lib/assistant.state.ts";
import { emptyForm } from "../src/web/lib/builder.form.ts";
import { memoryStore } from "./auth.memory.store.ts";
import { freshDb, user } from "./db.fixture.ts";
import { call, fakeModel, say } from "./fake.model.ts";

const ORIGIN = "https://market.test";
const PATCH = {
  summary: "First draft", title: "A11y Reviewer", does: "Reviews React components for accessibility problems", when: "reviewing components", notFor: "visual design critique",
  prompt: "# Role\nYou review components.\n## Steps\nRead the files.", tools: [{ name: "Read", reason: "read" }], category: "review", tags: ["a11y"], icon: { name: "imp", color: "teal" },
};
let d: BuilderDeps;
let token: string | null;
const realFetch = globalThis.fetch;
const env = () => loadBuilderConfig({ ANTHROPIC_API_KEY: "sk-test-secret" })!;

beforeEach(() => {
  const db = freshDb();
  const mem = memoryStore();
  const u = user(db, "alice");
  mem.store.upsertUser({ githubId: u.githubId!, handle: "alice", displayName: "alice", avatarUrl: null });
  token = issueToken(mem.store, u.id, "t", ["publish"], 1).token;
  d = { db, cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1 }, store: mem.store, builder: env(), fetch: fakeModel([say("hi")]).fetch, now: () => Date.UTC(2026, 6, 1, 12) };
  // the browser's fetch, answered by the real handler
  globalThis.fetch = ((url: string, init: RequestInit) =>
    handleAssistant(new Request(`${ORIGIN}${url}`, { ...init, headers: { ...(init.headers as object), ...(token ? { authorization: `Bearer ${token}` } : { origin: ORIGIN }) } }), d)) as unknown as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

const turn = async (text = "Review React components for accessibility") => {
  const s = chatReducer(initChat("create", emptyForm()), { type: "send", text });
  const events: AssistEvent[] = [];
  await streamChat(requestOf(s), (e) => events.push(e), undefined);
  return events;
};

describe("client against the real route", () => {
  test("one full turn: tool, draft with findings, text, done; the history comes back to send unchanged", async () => {
    d.fetch = fakeModel([call("update_draft", PATCH), say("Here is your bot.")]).fetch;
    const events = await turn();
    const kinds = events.map((e) => e.type);
    expect(kinds.slice(0, 2)).toEqual(["tool", "draft"]);
    expect(kinds.at(-1)).toBe("done");
    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toBe("Here is your bot.");
    const draft = events.find((e) => e.type === "draft")!;
    expect(draft).toMatchObject({ form: { title: "A11y Reviewer", tools: [{ name: "Read" }] }, changed: expect.arrayContaining(["title", "does", "prompt"]) });
    expect(Array.isArray((draft as { findings: unknown[] }).findings)).toBe(true);
    const done = events.at(-1)!;
    expect(done).toMatchObject({ type: "done", turnsLeft: 59 });
    // reduce it all and send the second turn with the returned history
    let s = chatReducer(initChat("create", emptyForm()), { type: "send", text: "go" });
    for (const e of events) s = chatReducer(s, { type: "event", event: e });
    expect(s.form.title).toBe("A11y Reviewer");
    expect(s.busy).toBe(false);
    const second: AssistEvent[] = [];
    await streamChat(requestOf(chatReducer(s, { type: "send", text: "make it stricter" })), (e) => second.push(e));
    expect(second.at(-1)).toMatchObject({ type: "done" });
  });

  test("two turns through the route: the server gets the first goal and its own question back (ask_user, then the answer)", async () => {
    const model = fakeModel([call("ask_user", { question: "How strict should it be?", choices: ["Strict", "Relaxed"] }), say("Strict it is."), say("ok")]);
    d.fetch = model.fetch;
    let s = initChat("create", emptyForm());
    const play = async (text: string) => {
      s = chatReducer(s, { type: "send", text });
      await streamChat(requestOf(s), (event) => { s = chatReducer(s, { type: "event", event }); });
    };
    await play("Review React components for accessibility");
    expect(s.items.some((i) => i.kind === "ask")).toBe(true);
    await play("Strict");
    await play("Thanks");
    expect(s.busy).toBe(false);
    const sent = model.seen[1]!.body.messages as { role: string; content: unknown }[];
    expect(JSON.stringify(sent)).toContain("Review React components for accessibility");
    expect(JSON.stringify(sent)).toContain("How strict should it be?");
    expect(sent.at(-1)).toMatchObject({ role: "user" });
    expect(JSON.stringify(sent.at(-1))).toContain("Strict");
    // third turn still carries turn one and two
    expect(JSON.stringify(model.seen[2]!.body.messages)).toContain("Strict it is.");
    expect(JSON.stringify(model.seen[2]!.body.messages)).toContain("Review React components");
  });

  test("ask and declined events reach the reducer", async () => {
    d.fetch = fakeModel([call("ask_user", { question: "How strict?", choices: ["Strict", "Relaxed"] })]).fetch;
    expect((await turn()).find((e) => e.type === "ask")).toMatchObject({ question: "How strict?", choices: ["Strict", "Relaxed"] });
    d.fetch = fakeModel([call("decline", { reason: "x", category: "off_topic" })]).fetch;
    const ev = await turn("write me a poem");
    expect(ev.map((e) => e.type)).toContain("declined");
    expect(ev.some((e) => e.type === "error")).toBe(false);
  });

  const refusal = async () => (await turn()).at(-1) as Extract<AssistEvent, { type: "error" }>;
  const good = () => token;

  test("every refusal and the stream error map to their own words", async () => {
    const valid = good();
    const got: Record<string, Extract<AssistEvent, { type: "error" }>> = {};
    const bad: AssistEvent[] = [];
    await streamChat({ mode: "create", form: emptyForm(), messages: [{ role: "user", content: "" }] }, (e) => bad.push(e)); // 1-4000 characters required
    got.bad_field = bad[0] as never;
    token = null; got.unauthorized = await refusal(); token = valid;
    d.assistantLimiter = { take: () => false } as never; got.rate_limited = await refusal(); d.assistantLimiter = undefined;
    d.db.query("INSERT INTO assistant_usage (user_id, day, messages) VALUES (1, '2026-07-01', 60) ON CONFLICT (user_id, day) DO UPDATE SET messages = 60").run(); got.message_limit = await refusal();
    d.db.query("DELETE FROM assistant_usage").run();
    d.builder = { ...env(), dailyUsdCap: 0 }; got.builder_budget = await refusal(); d.builder = env();
    setSettings(d.db, { "assistant.declinesBeforeBlock": "1" });
    d.fetch = fakeModel([call("decline", { reason: "x", category: "harmful" })]).fetch; await turn(); got.assistant_paused = await refusal();
    setSettings(d.db, { "assistant.declinesBeforeBlock": "5" });
    d.builder = null; got.builder_disabled = await refusal(); d.builder = env();
    d.fetch = fakeModel([{ content: [], status: 500 }]).fetch; got.model_error = await refusal();

    expect(got.bad_field).toMatchObject({ code: "bad_field", retry: false });
    for (const k of ["unauthorized", "rate_limited", "message_limit", "builder_budget", "assistant_paused", "builder_disabled", "model_error"]) expect(got[k]!.code).toBe(k);
    expect(got.model_error!.retry).toBe(true);
    // the wording ignores the server's retry flag for refusals: a cap or a pause is never "try again now"
    const views = Object.values(got).map((e) => assistantErrorView(e.code, e.message, e.retry, false));
    expect(new Set(views.map((v) => v.title)).size).toBe(views.length);
    expect(views.find((v, i) => Object.keys(got)[i] === "builder_disabled")!.notSetUp).toBe(true);
    expect(views.filter((v) => v.retry).length).toBe(2); // rate_limited and model_error only
  });

  test("a stream error is terminal: the model error event is last and there is no done", async () => {
    d.fetch = fakeModel([{ content: [], status: 500 }]).fetch;
    const ev = await turn();
    expect(ev.map((e) => e.type)).toEqual(["error"]);
  });
});
