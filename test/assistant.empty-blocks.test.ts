import { beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { handleAssistant } from "../src/builder/assistant.api.ts";
import { cleanHistory, prepareHistory, type Msg } from "../src/builder/assistant.history.ts";
import { callModel } from "../src/builder/assistant.model.ts";
import { describeFixes, noFixes, normaliseMessages } from "../src/builder/assistant.normalise.ts";
import type { BuilderDeps } from "../src/builder/builder.api.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { assistantErrorView } from "../src/web/lib/assistant.error.ts";
import { memoryStore } from "./auth.memory.store.ts";
import { freshDb, user } from "./db.fixture.ts";
import { fakeModel, readEvents, say, strictProblem } from "./fake.model.ts";

const ORIGIN = "https://market.test";
let d: BuilderDeps;
let token: string;
const chat = async (messages: unknown) =>
  (await handleAssistant(new Request(`${ORIGIN}/v1/builder/chat`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ messages }) }), d))!;
const ASK = { question: "Which sites?", choices: [{ label: "News" }] };
const use = { type: "tool_use" as const, id: "t1", name: "ask_user", input: ASK };
const real = { type: "tool_result" as const, tool_use_id: "t1", content: "real answer" };

beforeEach(() => {
  const db = freshDb();
  const mem = memoryStore();
  const u = user(db, "alice");
  mem.store.upsertUser({ githubId: u.githubId!, handle: "alice", displayName: "alice", avatarUrl: null });
  token = issueToken(mem.store, u.id, "t", ["publish"], 1).token;
  d = { db, cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1 }, store: mem.store, builder: loadBuilderConfig({ ANTHROPIC_API_KEY: "sk-test-secret" })!, fetch: fakeModel([say("hi")]).fetch, now: () => Date.UTC(2026, 6, 1, 12) };
});

describe("the owner's two-message flow through the strict fake", () => {
  test("message 1 stores no empty block; message 2 with an old broken history succeeds", async () => {
    d.fetch = fakeModel([{ content: [{ type: "text", text: "" }, use], stop: "tool_use" }]).fetch;
    const first = await readEvents(await chat([{ role: "user", content: "test jawab y n" }]));
    expect(first.events.some(([e]) => e === "error")).toBe(false);
    expect(JSON.stringify(first.events.find(([e]) => e === "done")![1].messages)).not.toContain('"text":""');

    const broken = [{ role: "user", content: "test jawab y n" }, { role: "assistant", content: [{ type: "text", text: "" }, use] }, { role: "user", content: "aku mau membuat bot untuk mencari data diinternet" }];
    const m2 = fakeModel([say("What should it search?")]);
    d.fetch = m2.fetch;
    const second = await readEvents(await chat(broken));
    expect(second.events.map(([e]) => e)).not.toContain("error");
    expect(second.events.map(([e]) => e)).toContain("done");
    expect(strictProblem(m2.seen[0]!.body.messages)).toBeNull();
  });
  test("the strict fake rejects what the API rejects", () => {
    expect(strictProblem([{ role: "user", content: [{ type: "text", text: "" }] }])).toContain("non-empty");
    expect(strictProblem([{ role: "user", content: "a" }, { role: "assistant", content: "b" }])).toContain("last");
  });
});

describe("normaliseMessages", () => {
  const ok = (m: Msg[]) => { const n = normaliseMessages(m); expect(strictProblem(n)).toBeNull(); return n; };
  test("drops blank text and empty messages, merges neighbours, starts and ends on a user message", () => {
    const n = ok([
      { role: "assistant", content: "orphan first" }, { role: "user", content: "a" }, { role: "assistant", content: "  " },
      { role: "user", content: [{ type: "text", text: "" }, { type: "text", text: "b" }] },
      { role: "assistant", content: [{ type: "text", text: "" }] }, { role: "assistant", content: "c" }, { role: "user", content: "d" }, { role: "assistant", content: "trailing" },
    ]);
    expect(n).toEqual([{ role: "user", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }, { role: "assistant", content: "c" }, { role: "user", content: "d" }]);
  });
  test("all blank gives nothing to send", () => {
    expect(normaliseMessages([{ role: "user", content: " " }, { role: "assistant", content: "" }])).toEqual([]);
  });
  test("stubs an unanswered tool_use with non-empty text and drops an orphan tool_result", () => {
    const n = ok([{ role: "user", content: [{ type: "tool_result", tool_use_id: "gone", content: "x" }, { type: "text", text: "hi" }] }, { role: "assistant", content: [use] }, { role: "user", content: "next" }]);
    expect(n[0]).toEqual({ role: "user", content: "hi" });
    const stub = (n[2]!.content as { type: string; content?: string }[])[0]!;
    expect(stub.type).toBe("tool_result");
    expect(stub.content!.trim()).not.toBe("");
  });
  test("tool_use, user text, then the real tool_result: the real result moves first and is not stubbed", () => {
    const n = ok([{ role: "user", content: "go" }, { role: "assistant", content: [use] }, { role: "user", content: "typed first" }, { role: "user", content: [real] }, { role: "user", content: "x" }]);
    expect(n[2]!.content).toEqual([real, { type: "text", text: "typed first" }, { type: "text", text: "x" }]);
  });
  test("prepareHistory pairs the same way", () => {
    const h = prepareHistory([{ role: "user", content: "go" }, { role: "assistant", content: [use] }, { role: "user", content: "typed" }]);
    expect((h[2]!.content as { content?: string }[])[0]!.content).toBeTruthy();
  });
  test("describeFixes is null for a clean request and counts only otherwise", () => {
    const f = noFixes();
    normaliseMessages([{ role: "user", content: "fine" }], f);
    expect(describeFixes(f)).toBeNull();
    normaliseMessages([{ role: "user", content: "secret words" }, { role: "assistant", content: "" }, { role: "user", content: "more" }], f);
    expect(describeFixes(f)).toContain("blank blocks dropped=1");
    expect(describeFixes(f)).not.toContain("secret");
  });
});

describe("producers drop empty text", () => {
  test("cleanHistory skips blank stored messages and blocks", () => {
    expect(cleanHistory([{ role: "user", content: "a" }, { role: "assistant", content: "" }, { role: "assistant", content: [{ type: "text", text: " " }] }, { role: "user", content: "b" }])).toEqual([{ role: "user", content: "a" }, { role: "user", content: "b" }]);
  });
  test.each([{ stream: true }, { stream: false }])("model answers never carry an empty text block (stream=$stream)", async ({ stream }) => {
    const m = fakeModel([{ content: [{ type: "text", text: "" }, use], stop: "tool_use" }], { stream });
    const ans = await callModel(d.builder!, m.fetch, { system: "s", tools: [], messages: [{ role: "user", content: "hi" }] }, new AbortController().signal, () => {});
    expect(ans.content).toEqual([use]);
  });
});

describe("provider 4xx and 5xx", () => {
  const run = async (status: number) => {
    d.fetch = fakeModel([{ content: [], status }]).fetch;
    return (await readEvents(await chat([{ role: "user", content: "secret user words" }]))).events[0]!;
  };
  test("400 is request_rejected without retry; the log has the provider's words and no user text", async () => {
    const logs: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { logs.push(a.join(" ")); };
    try {
      expect(await run(400)).toEqual(["error", { code: "request_rejected", message: expect.stringContaining("Start a new chat"), retry: false }]);
    } finally { console.error = orig; }
    expect(logs.join("\n")).toContain("model API answered 400: provider says no");
    expect(logs.join("\n")).not.toContain("secret user words");
  });
  test("401 is a config error without retry, named in the log", async () => {
    const logs: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { logs.push(a.join(" ")); };
    try {
      expect(await run(401)).toEqual(["error", { code: "assistant_config", message: expect.stringContaining("isn't set up correctly"), retry: false }]);
    } finally { console.error = orig; }
    expect(logs.join("\n")).toContain("answered 401");
  });
  test.each([408, 429, 500, 503])("%d still retries as model_error", async (status) => {
    expect((await run(status))[1]).toMatchObject({ code: "model_error", retry: true });
  });
  test("error views: rejected offers a new chat and no retry; config links admins to settings", () => {
    expect(assistantErrorView("request_rejected", "", false, false)).toMatchObject({ newChat: true, retry: false });
    expect(assistantErrorView("assistant_config", "", false, true)).toMatchObject({ settings: true, retry: false, newChat: false });
    expect(assistantErrorView("assistant_config", "", false, false).settings).toBe(false);
    expect(assistantErrorView("model_error", "", true, false)).toMatchObject({ newChat: false, retry: true });
  });
});
