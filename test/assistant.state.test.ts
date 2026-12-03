import { describe, expect, test } from "bun:test";
import { createSseParser, streamChat, toEvent, type AssistEvent, type HistoryMessage } from "../src/web/lib/assistant.client.ts";
import { assistantErrorView } from "../src/web/lib/assistant.error.ts";
import {
  CHAT_TTL_MS, canRegenerate, chatReducer, chatKey, clearChat, initChat, lastUserText, loadChat, requestOf, restoreChat, saveChat, trimHistory, UNDO_LIMIT,
  type ChatAction, type ChatState,
} from "../src/web/lib/assistant.state.ts";
import { emptyForm, type BotForm } from "../src/web/lib/builder.form.ts";

const form = (title: string, o: Partial<BotForm> = {}): BotForm => ({ ...emptyForm(), title, slug: title.toLowerCase(), ...o });
const run = (s: ChatState, ...as: ChatAction[]) => as.reduce(chatReducer, s);
const ev = (event: AssistEvent): ChatAction => ({ type: "event", event });
const draft = (title: string, changed = ["title"]): ChatAction => ev({ type: "draft", form: form(title), changed, summary: `Named it ${title}`, findings: [] });
const fresh = () => initChat("create", emptyForm());
function memoryStore(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; } };
}

describe("chat reducer: one case per server event", () => {
  test("send adds the user line and goes busy; text deltas grow one streaming reply, done closes it", () => {
    const s = run(fresh(), { type: "send", text: "Review PRs" }, ev({ type: "text", delta: "Sure" }), ev({ type: "text", delta: ", on it." }));
    expect(s.busy).toBe(true);
    expect(s.items.map((i) => i.kind)).toEqual(["user", "assistant"]);
    expect(s.items[1]).toMatchObject({ text: "Sure, on it.", streaming: true });
    const d = run(s, ev({ type: "done", messages: [{ role: "assistant", content: "Sure, on it." }], turnsLeft: 41 }));
    expect(d.busy).toBe(false);
    expect(d.items[1]).toMatchObject({ streaming: false });
    expect(d.turnsLeft).toBe(41);
    expect(d.history).toHaveLength(2);
  });

  test("tool rows end the streaming text, so the next text is a new reply", () => {
    const s = run(fresh(), { type: "send", text: "x" }, ev({ type: "text", delta: "a" }), ev({ type: "tool", name: "update_draft", label: "Filling in the bot" }), ev({ type: "text", delta: "b" }));
    expect(s.items.map((i) => i.kind)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(s.items[1]).toMatchObject({ streaming: false });
  });

  test("draft replaces the form and findings, highlights the changed fields, and can be undone", () => {
    const s = run(fresh(), { type: "send", text: "x" }, draft("Alpha"));
    expect(s.form.title).toBe("Alpha");
    expect(s.highlight).toEqual(["title"]);
    expect(s.items.at(-1)).toMatchObject({ kind: "draft", summary: "Named it Alpha" });
    const u = run(s, { type: "undo" });
    expect(u.form.title).toBe("");
    expect(u.items.at(-1)).toMatchObject({ undone: true });
    expect(run(u, { type: "undo" })).toBe(u);
  });

  test("undo keeps the last 10 drafts only", () => {
    let s = run(fresh(), { type: "send", text: "x" });
    for (let i = 0; i < UNDO_LIMIT + 3; i++) s = run(s, draft(`B${i}`));
    expect(s.undo).toHaveLength(UNDO_LIMIT);
    for (let i = 0; i < UNDO_LIMIT; i++) s = run(s, { type: "undo" });
    expect(s.form.title).toBe("B2");
  });

  test("proposal keeps the form untouched until accepted; reject leaves it, accept applies it", () => {
    const base = initChat("edit", form("Base"));
    const p = run(base, { type: "send", text: "shorter" }, ev({ type: "proposal", form: form("Base", { does: "Short" }), changed: ["does"], summary: "Shorter", bump: "minor", changelog: "Shorter answers", findings: [] }));
    const item = p.items.at(-1)!;
    expect(item).toMatchObject({ kind: "proposal", status: "pending", bump: "minor", before: { does: "" } });
    expect(p.form.does).toBe("");
    expect(run(p, { type: "proposal", id: item.id, status: "rejected" }).form.does).toBe("");
    const a = run(p, { type: "proposal", id: item.id, status: "accepted" });
    expect(a.form.does).toBe("Short");
    expect(a.items.at(-1)).toMatchObject({ status: "accepted" });
    expect(canRegenerate(run(a, { type: "event", event: { type: "done", messages: [], turnsLeft: 3 } }))).toBe(false);
  });

  test("sending again rejects a pending proposal and closes an open question", () => {
    const s = run(initChat("edit", form("Base")), { type: "send", text: "a" },
      ev({ type: "proposal", form: form("Base"), changed: [], summary: "", bump: "patch", changelog: "", findings: [] }),
      ev({ type: "ask", id: "q1", question: "Which?", choices: ["A", "B"], allowFree: true }), { type: "send", text: "A" });
    expect(s.items.find((i) => i.kind === "proposal")).toMatchObject({ status: "rejected" });
    expect(s.items.find((i) => i.kind === "ask")).toMatchObject({ answered: true });
  });

  test("ask keeps its choices; declined is a notice, not an error", () => {
    const s = run(fresh(), { type: "send", text: "x" }, ev({ type: "ask", id: "q", question: "Tone?", choices: ["Strict", "Friendly"], allowFree: false }),
      ev({ type: "declined", message: "I can only help build bots." }));
    expect(s.items.at(-2)).toMatchObject({ kind: "ask", choices: ["Strict", "Friendly"], allowFree: false });
    expect(s.items.at(-1)).toMatchObject({ kind: "notice", text: "I can only help build bots." });
    expect(s.items.some((i) => i.kind === "error")).toBe(false);
  });

  test("error stops the turn and keeps what streamed so far; stop does the same without an error row", () => {
    const e = run(fresh(), { type: "send", text: "x" }, ev({ type: "text", delta: "par" }), ev({ type: "error", code: "model_error", message: "down", retry: true }));
    expect(e.busy).toBe(false);
    expect(e.items.map((i) => i.kind)).toEqual(["user", "assistant", "error"]);
    const st = run(fresh(), { type: "send", text: "x" }, ev({ type: "text", delta: "par" }), { type: "stop" });
    expect(st.busy).toBe(false);
    expect(st.items.at(-1)).toMatchObject({ kind: "assistant", text: "par", streaming: false });
  });

  test("regenerate drops the reply, rolls back its drafts and keeps the user message; retry after an error works the same way", () => {
    const base = run(fresh(), { type: "send", text: "one" }, draft("First"), ev({ type: "done", messages: [], turnsLeft: 9 }));
    const s = run(base, { type: "send", text: "two" }, draft("Second"), ev({ type: "text", delta: "hi" }), ev({ type: "done", messages: [], turnsLeft: 8 }));
    expect(canRegenerate(s)).toBe(true);
    const r = run(s, { type: "send", text: lastUserText(s), regenerate: true });
    expect(r.items.at(-1)).toMatchObject({ kind: "user", text: "two" });
    expect(r.form.title).toBe("First");
    expect(r.undo).toHaveLength(1);
    expect(r.busy).toBe(true);
    const err = run(r, ev({ type: "error", code: "network", message: "x", retry: true }));
    expect(run(err, { type: "send", text: "two", regenerate: true }).items.map((i) => i.kind).slice(-1)).toEqual(["user"]);
  });

  test("done trims long history to a plain user message and marks where the assistant's memory starts", () => {
    let s = fresh();
    for (let i = 0; i < 20; i++) s = run(s, { type: "send", text: `u${i}` }, ev({ type: "done", messages: [{ role: "assistant", content: `a${i}` }], turnsLeft: null }));
    expect(s.history).toHaveLength(24);
    expect(s.history[0]).toEqual({ role: "user", content: "u8" });
    expect(s.contextFrom).toBe(s.items.filter((i) => i.kind === "user")[8]!.id);
  });
});

describe("history across turns", () => {
  const reply = (t: string): AssistEvent => ({ type: "done", messages: [{ role: "assistant", content: t }], turnsLeft: 5 });

  test("done appends the turn's new messages to what was sent, so the next request carries the whole conversation", () => {
    let s = run(fresh(), { type: "send", text: "goal" }, ev(reply("what tone?")));
    expect(s.history).toEqual([{ role: "user", content: "goal" }, { role: "assistant", content: "what tone?" }]);
    s = run(s, { type: "send", text: "strict" });
    expect(requestOf(s).messages.map((m) => m.content)).toEqual(["goal", "what tone?", "strict"]);
  });

  test("regenerate goes back to the history before the discarded turn", () => {
    let s = run(fresh(), { type: "send", text: "one" }, ev(reply("A1")), { type: "send", text: "two" }, ev(reply("A2")));
    s = run(s, { type: "send", text: "two", regenerate: true });
    expect(requestOf(s).messages.map((m) => m.content)).toEqual(["one", "A1", "two"]);
    s = run(s, ev(reply("A2b")));
    expect(s.history.map((m) => m.content)).toEqual(["one", "A1", "two", "A2b"]);
  });

  test("retry after an error resends the same turn without duplicating the user message", () => {
    let s = run(fresh(), { type: "send", text: "one" }, ev({ type: "error", code: "network", message: "x", retry: true }));
    s = run(s, { type: "send", text: "one", regenerate: true });
    expect(requestOf(s).messages).toEqual([{ role: "user", content: "one" }]);
  });

  test("after an error that is not retried the next message still carries the failed one; retry does not duplicate it", () => {
    const failed = run(fresh(), { type: "send", text: "one" }, ev({ type: "error", code: "network", message: "x", retry: true }));
    expect(failed.history.map((m) => m.role)).toEqual(["user", "assistant"]);
    const next = run(failed, { type: "send", text: "two" });
    expect(requestOf(next).messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(requestOf(next).messages[0]).toEqual({ role: "user", content: "one" });
    expect(requestOf(run(failed, { type: "send", text: "one", regenerate: true })).messages).toEqual([{ role: "user", content: "one" }]);
  });

  test("declined with retract replaces the text and tool rows streamed this turn; without it the reply stays", () => {
    const streamed = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "tool", name: "t", label: "Working" }), ev({ type: "text", delta: "Sure, here is the poem" }));
    const r = run(streamed, ev({ type: "declined", message: "I can only help build bots.", retract: true }), ev({ type: "done", messages: [{ role: "assistant", content: "declined" }], turnsLeft: 4 }));
    expect(r.items.map((i) => i.kind)).toEqual(["user", "notice"]);
    expect(JSON.stringify(r.history)).not.toContain("poem");
    expect(run(streamed, ev({ type: "declined", message: "no" })).items.map((i) => i.kind)).toEqual(["user", "tool", "assistant", "notice"]);
    // earlier turns are untouched
    const two = run(r, { type: "send", text: "y" }, ev({ type: "text", delta: "old" }), ev({ type: "declined", message: "no", retract: true }));
    expect(two.items.map((i) => i.kind)).toEqual(["user", "notice", "user", "notice"]);
  });

  test("stop records the turn: the user message and what streamed, so history matches the chat; regenerate can still undo it", () => {
    let s = run(fresh(), { type: "send", text: "one" }, ev(reply("A1")), { type: "send", text: "two" }, ev({ type: "text", delta: "part" }), { type: "stop" });
    expect(s.history.map((m) => m.content)).toEqual(["one", "A1", "two", "part"]);
    expect(s.history.at(-1)!.role).toBe("assistant");
    const noText = run(fresh(), { type: "send", text: "x" }, { type: "stop" });
    expect(noText.history.map((m) => m.role)).toEqual(["user", "assistant"]);
    s = run(s, { type: "send", text: "two", regenerate: true });
    expect(requestOf(s).messages.map((m) => m.content)).toEqual(["one", "A1", "two"]);
    expect(run(fresh(), { type: "stop" }).history).toEqual([]);
  });

  test("several proposals in one edit turn become one: the later form, the first before, the biggest bump, the union of fields", () => {
    const prop = (does: string, changed: string[], bump: "patch" | "minor" | "major"): AssistEvent =>
      ({ type: "proposal", form: form("Base", { does }), changed, summary: does, bump, changelog: `c-${does}`, findings: [] });
    const s = run(initChat("edit", form("Base")), { type: "send", text: "x" }, ev(prop("One", ["does"], "minor")), ev({ type: "tool", name: "update_draft", label: "x" }), ev(prop("Two", ["does", "tags"], "patch")));
    const ps = s.items.filter((i) => i.kind === "proposal");
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ form: { does: "Two" }, before: { does: "" }, bump: "minor", changed: ["does", "tags"], changelog: "c-Two", summary: "Two" });
    // a new turn starts a new proposal
    const next = run(s, { type: "send", text: "y" }, ev(prop("Three", ["does"], "patch")));
    expect(next.items.filter((i) => i.kind === "proposal")).toHaveLength(2);
  });
});

describe("history trim", () => {
  const use = (id: string): HistoryMessage => ({ role: "assistant", content: [{ type: "tool_use", id, name: "update_draft", input: {} }] });
  const res = (id: string): HistoryMessage => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] });

  test("short history is untouched", () => {
    const h: HistoryMessage[] = [{ role: "user", content: "a" }];
    expect(trimHistory(h)).toBe(h);
  });

  test("never starts on a tool result: the cut moves forward to the next user message", () => {
    const h: HistoryMessage[] = [{ role: "user", content: "u0" }, use("t1"), res("t1"), { role: "assistant", content: "done" }, { role: "user", content: "u1" }, { role: "assistant", content: "a1" }];
    const t = trimHistory(h, 4); // naive cut would start at the tool result
    expect(t[0]).toEqual({ role: "user", content: "u1" });
    expect(t).toHaveLength(2);
  });

  test("a tool call and its result stay together when the cut falls on a plain user message", () => {
    const h: HistoryMessage[] = [{ role: "assistant", content: "old" }, { role: "user", content: "u1" }, use("t2"), res("t2"), { role: "assistant", content: "ok" }];
    expect(trimHistory(h, 4)).toEqual(h.slice(1));
  });

  test("requestOf sends mode, the form and the new message after the history", () => {
    const s = run({ ...initChat("edit", form("Bot")), history: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] as HistoryMessage[] }, { type: "send", text: "c" });
    const r = requestOf(s);
    expect(r).toMatchObject({ mode: "edit", form: { title: "Bot" } });
    expect("id" in r).toBe(false);
    expect(r.messages.at(-1)).toEqual({ role: "user", content: "c" });
    expect(r.messages).toHaveLength(3);
  });
});

describe("chat storage", () => {
  const filled = () => run(fresh(), { type: "send", text: "hi" }, draft("Saved"), ev({ type: "done", messages: [{ role: "user", content: "hi" }], turnsLeft: 5 }));

  test("a chat resumes for the same user and bot, and is separate per handle", () => {
    const st = memoryStore();
    saveChat(st, "ada", "new", filled(), 1000);
    const back = restoreChat("create", loadChat(st, "ada", "new", 2000)!);
    expect(back.form.title).toBe("Saved");
    expect(back.items).toHaveLength(2);
    expect(back.busy).toBe(false);
    expect(loadChat(st, "bob", "new", 2000)).toBeNull();
    expect(loadChat(st, "ada", "me/other", 2000)).toBeNull();
  });

  test("a chat older than 30 days is dropped and deleted; a corrupt value loads as nothing", () => {
    const st = memoryStore();
    saveChat(st, "ada", "new", filled(), 0);
    expect(loadChat(st, "ada", "new", CHAT_TTL_MS)).not.toBeNull();
    expect(loadChat(st, "ada", "new", CHAT_TTL_MS + 1)).toBeNull();
    expect(st.getItem(chatKey("ada", "new"))).toBeNull();
    st.setItem(chatKey("ada", "new"), "{nope");
    expect(loadChat(st, "ada", "new")).toBeNull();
  });

  test("edit mode keeps the freshly loaded published form, not the saved one; an empty chat is not stored; clear removes it", () => {
    const st = memoryStore();
    saveChat(st, "ada", "new", fresh());
    expect(st.length).toBe(0);
    saveChat(st, "ada", "ada/bot", filled(), 5);
    const back = restoreChat("edit", loadChat(st, "ada", "ada/bot", 6)!, form("Published"));
    expect(back.form.title).toBe("Published");
    clearChat(st, "ada", "ada/bot");
    expect(loadChat(st, "ada", "ada/bot")).toBeNull();
  });
});

describe("event stream client", () => {
  const sse = (...blocks: string[]) => blocks.join("");
  const block = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  test("SSE parser: blocks split across chunks, pings and CRLF handled", () => {
    const got: [string, unknown][] = [];
    const p = createSseParser((e, d) => got.push([e, d]));
    p.push(": ping\n\nevent: text\ndata: {\"delta\":\"a");
    p.push("b\"}\r\n\r\nevent: done\ndata: {\"messages\":[],\"turnsLeft\":3}\n\n");
    expect(got).toEqual([["text", { delta: "ab" }], ["done", { messages: [], turnsLeft: 3 }]]);
  });

  test("toEvent normalises every event type and ignores unknown ones", () => {
    expect(toEvent("ask", { id: "q", question: "?", choices: ["a", "b", "c", "d", "e"] })).toMatchObject({ choices: ["a", "b", "c", "d"], allowFree: true });
    expect(toEvent("proposal", { form: { title: "T" }, bump: "huge" })).toMatchObject({ bump: "patch", form: { title: "T", tools: [{ name: "Read", reason: "" }] } });
    expect(toEvent("draft", { form: {}, findings: { ok: false, issues: [{ code: "x", message: "Bad slug", field: "name" }], scan: { verdict: "ok", findings: [] }, quality: null } }))
      .toMatchObject({ findings: [{ field: "slug", blocking: true, message: "Bad slug" }] });
    expect(toEvent("declined", { message: "no" })).toEqual({ type: "declined", message: "no", retract: false });
    expect(toEvent("declined", { message: "no", retract: true })).toMatchObject({ retract: true });
    expect(toEvent("future", {})).toBeNull();
  });

  const withFetch = async (fn: () => Promise<Response>, run: () => Promise<void>) => {
    const real = globalThis.fetch;
    globalThis.fetch = fn as unknown as typeof fetch;
    try { await run(); } finally { globalThis.fetch = real; }
  };
  const collect = async (signal?: AbortSignal) => {
    const out: AssistEvent[] = [];
    await streamChat({ mode: "create", form: emptyForm(), messages: [{ role: "user", content: "hi" }] }, (e) => out.push(e), signal);
    return out;
  };

  test("streams events from an SSE response; a stream that ends without done becomes an interrupted error", async () => {
    const mk = (body: string) => () => Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    await withFetch(mk(sse(block("text", { delta: "hi" }), block("done", { messages: [], turnsLeft: 2 }))), async () => {
      expect((await collect()).map((e) => e.type)).toEqual(["text", "done"]);
    });
    await withFetch(mk(block("text", { delta: "hi" })), async () => {
      expect(await collect()).toMatchObject([{ type: "text" }, { type: "error", code: "interrupted", retry: true }]);
    });
  });

  test("HTTP and network failures become error events; an aborted call reports nothing", async () => {
    await withFetch(() => Promise.resolve(Response.json({ error: { code: "message_limit", message: "cap" } }, { status: 429 })), async () => {
      expect(await collect()).toEqual([{ type: "error", code: "message_limit", message: "cap", retry: true }]);
    });
    await withFetch(() => Promise.resolve(new Response("{}", { status: 401 })), async () => {
      expect(await collect()).toMatchObject([{ type: "error", code: "unauthorized", retry: false }]);
    });
    await withFetch(() => Promise.reject(new TypeError("offline")), async () => {
      expect(await collect()).toMatchObject([{ type: "error", code: "network", retry: true }]);
    });
    const ac = new AbortController();
    ac.abort();
    await withFetch(() => Promise.reject(new DOMException("aborted", "AbortError")), async () => {
      expect(await collect(ac.signal)).toEqual([]);
    });
  });

  test("each cause has its own wording: daily cap, paused, not set up, offline", () => {
    const titles = ["message_limit", "assistant_paused", "builder_disabled", "network", "model_error", "builder_budget"].map((c) => assistantErrorView(c, "", false, false).title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(assistantErrorView("message_limit", "", false, false)).toMatchObject({ retry: false, advanced: true });
    expect(assistantErrorView("builder_disabled", "", false, true)).toMatchObject({ settings: true, notSetUp: true });
    expect(assistantErrorView("builder_disabled", "", false, false).settings).toBe(false);
    expect(assistantErrorView("network", "", false, false).retry).toBe(true);
  });
});
