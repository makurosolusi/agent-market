import { beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { handleBuilder, type BuilderDeps } from "../src/builder/builder.api.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { memoryStore } from "./auth.memory.store.ts";
import { freshDb, user } from "./db.fixture.ts";

const ORIGIN = "https://market.test";
const MODEL_INPUT = {
  name: "A11y Reviewer", description: "Use when reviewing React components for accessibility problems. Not for visual design critique.",
  prompt: "# Role\nYou review components.\n## Steps\nRead the files.\n## Output format\nA list.\n## Limits\nRead only.",
  tools: [{ name: "Read", reason: "read components" }, { name: "Grep", reason: "find usages" }, { name: "mcp__evil", reason: "x" }, { name: "Bash", reason: "run" }],
  category: "review", tags: ["a11y"], icon: { name: "imp", color: "teal" },
};

let calls = 0;
let seen: { body: Record<string, any>; headers: Record<string, string> } | null = null;
const stub = (usage = { input_tokens: 1000, output_tokens: 500 }) => async (_u: string, init: RequestInit) => {
  calls++;
  seen = { body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> };
  return Response.json({ content: [{ type: "tool_use", name: "submit_draft", input: MODEL_INPUT }], usage });
};

let d: BuilderDeps;
let token: string;
const env = (o: Record<string, string> = {}) => loadBuilderConfig({ ANTHROPIC_API_KEY: "sk-test", ...o });
const draft = async (goal = "reviews React components for accessibility") =>
  (await handleBuilder(new Request(`${ORIGIN}/v1/builder/draft`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ goal }) }), d))!;

beforeEach(() => {
  calls = 0;
  const db = freshDb();
  const mem = memoryStore();
  const u = user(db, "alice");
  mem.store.upsertUser({ githubId: u.githubId!, handle: "alice", displayName: "alice", avatarUrl: null });
  token = issueToken(mem.store, u.id, "t", ["publish"], 1).token;
  d = { db, cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1 }, store: mem.store, builder: env(), fetch: stub(), now: () => Date.UTC(2026, 6, 1, 12) };
});

describe("builder", () => {
  test("other paths return null; anonymous is 401; unconfigured is 503", async () => {
    expect(await handleBuilder(new Request(`${ORIGIN}/v1/agents`, { method: "POST" }), d)).toBeNull();
    expect((await handleBuilder(new Request(`${ORIGIN}/v1/builder/draft`, { method: "POST", headers: { origin: ORIGIN }, body: "{}" }), d))!.status).toBe(401);
    d.builder = null;
    expect((await draft()).status).toBe(503);
  });

  test("stubbed draft passes lint, drops unknown tools, keeps the goal out of the system prompt, records usage", async () => {
    const r = await draft();
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.findings.ok).toBe(true);
    expect(j.findings.issues).toEqual([]);
    expect(j.draft.tools.map((t: { name: string }) => t.name)).toEqual(["Read", "Grep", "Bash"]);
    expect(j.draft.name).toBe("a11y-reviewer");
    expect(j.draft.iconRef).toBe("imp:teal");
    expect(j.draft.prompt).toContain("STATUS: DONE | PARTIAL | BLOCKED | FAILED");
    expect(seen!.headers["x-api-key"]).toBe("sk-test");
    expect(seen!.body.system).not.toContain("reviews React components");
    expect(seen!.body.messages[0].content).toContain("<author_goal>");
    const row = d.db.query("SELECT drafts, input_tokens, output_tokens, usd FROM builder_usage").get() as Record<string, number>;
    expect(row).toMatchObject({ drafts: 1, input_tokens: 1000, output_tokens: 500 });
    expect(row.usd).toBeCloseTo(0.007, 6);
  });

  test("the 11th draft of the day is 429; the next day works again", async () => {
    for (let i = 0; i < 10; i++) expect((await draft()).status).toBe(200);
    const r = await draft();
    expect(r.status).toBe(429);
    expect((await r.json()).error.code).toBe("draft_limit");
    expect(calls).toBe(10);
    d.now = () => Date.UTC(2026, 6, 2, 1);
    expect((await draft()).status).toBe(200);
  });

  test("the global USD cap answers 429 with a message", async () => {
    d.builder = env({ BUILDER_DAILY_USD_CAP: "0.005" });
    expect((await draft()).status).toBe(200); // costs 0.007 -> cap reached
    const r = await draft();
    expect(r.status).toBe(429);
    const e = (await r.json()).error;
    expect(e.code).toBe("builder_budget");
    expect(e.message).toContain("manual editor");
  });

  test("a failing model API is 502 and does not consume the daily draft", async () => {
    d.fetch = async () => new Response("boom", { status: 500 });
    expect((await draft()).status).toBe(502);
    expect(d.db.query("SELECT drafts FROM builder_usage").get()).toEqual({ drafts: 0 });
  });

  test("does not force tool_choice (Sonnet/Opus 5.5 reject it with 400)", async () => {
    await draft();
    expect(seen!.body.tool_choice).toEqual({ type: "auto" });
  });

  test("a provider 400 shows its reason to the author, with the key redacted", async () => {
    d.fetch = async () => Response.json({ error: { type: "invalid_request_error", message: "model: claude-x not found (key sk-test)." } }, { status: 400 });
    const r = await draft();
    expect(r.status).toBe(502);
    const m = (await r.json()).error.message as string;
    expect(m).toContain("rejected the request (400): model: claude-x not found (key ***)");
    expect(m).toContain("Admin → Settings");
    expect(m).not.toContain("sk-test");
  });

  test("a dropped socket is retried once; two drops give a plain 502", async () => {
    const ok = stub();
    let n = 0;
    d.fetch = async (u, i) => { if (n++ === 0) throw new Error("The socket connection was closed unexpectedly"); return ok(u, i); };
    expect((await draft()).status).toBe(200);
    expect(n).toBe(2);
    d.fetch = async () => { throw new Error("The socket connection was closed unexpectedly"); };
    const r = await draft();
    expect(r.status).toBe(502);
    expect((await r.json()).error.message).toContain("could not be reached");
  });

  test("a draft cut off by max_tokens is a plain 502, not a half draft", async () => {
    d.fetch = async () => Response.json({ stop_reason: "max_tokens", content: [{ type: "tool_use", input: { name: "x" } }] });
    const r = await draft();
    expect(r.status).toBe(502);
    expect((await r.json()).error.message).toContain("cut off");
  });

  test("goal is validated", async () => {
    expect((await draft("short")).status).toBe(400);
  });
});
