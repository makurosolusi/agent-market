import { beforeEach, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { getVersionFiles } from "../src/db/index.ts";
import { handlePublish } from "../src/publish/publish.api.ts";
import { MAX_BODY_BYTES, type PublishDeps } from "../src/publish/publish.http.ts";
import { memoryStore } from "./auth.memory.store.ts";
import { AGENT_MD, bundle, testSigner } from "./bundle.fixture.ts";
import { freshDb, user } from "./db.fixture.ts";

const ORIGIN = "https://market.test";
const signer = await testSigner();
let d: PublishDeps;
let token: string;

beforeEach(() => {
  const db = freshDb();
  const mem = memoryStore();
  d = { db, signer, cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1 }, store: mem.store, now: () => 1_000 };
  const u = user(db, "alice");
  mem.store.upsertUser({ githubId: u.githubId!, handle: "alice", displayName: "alice", avatarUrl: null });
  token = issueToken(mem.store, u.id, "t", ["publish"], 1).token;
});

const post = async (path: string, body: unknown) =>
  (await handlePublish(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), d))!;
const listing = { slug: "shooter", title: "Shooter", summary: "Screenshots", category: "review", tags: ["web"], license: "MIT" };

test("lint route reports bundle issues and file:line scan blocks", async () => {
  const bad = bundle("const k = 'sk-ant-abcdefghijklmnopqrstuv';\n");
  const res = await (await post("/v1/publish/lint", { agentMd: AGENT_MD, files: bad })).json() as any;
  expect(res.ok).toBe(false);
  expect(res.error.code).toBe("scan_blocked");
  expect(res.error.message).toContain("scripts/shot.mjs:1");
  expect(res.scan.findings[0].file).toBe("scripts/shot.mjs");
  const ok = await (await post("/v1/publish/lint", { agentMd: AGENT_MD, files: bundle() })).json() as any;
  expect(ok.ok).toBe(true);
  const noName = await (await post("/v1/publish/lint", { agentMd: AGENT_MD.replace("skills: [shooter]\n", ""), files: bundle() })).json() as any;
  expect(noName.error.code).toBe("skill_not_listed");
  expect((await post("/v1/publish/lint", { agentMd: AGENT_MD, files: "nope" })).status).toBe(400);
});

test("versions POST stores the bundle and queues it for code review (staff-less, review off)", async () => {
  expect((await post("/v1/agents", listing)).status).toBe(201);
  const res = await post("/v1/agents/alice/shooter/versions", { agentMd: AGENT_MD, version: "1.0.0", files: bundle() });
  expect(res.status).toBe(202);
  const body = await res.json() as any;
  expect(body.reasons).toContain("contains-code");
  expect(body.files.map((f: { path: string }) => f.path)).toEqual(["SKILL.md", "scripts/shot.mjs"]);
  const id = (d.db.query("SELECT id FROM agent_versions").get() as { id: number }).id;
  expect(getVersionFiles(d.db, id)).toHaveLength(2);
});

test("publish routes take up to 2 MiB; other routes keep the 300 KiB cap", async () => {
  const big = "a".repeat(MAX_BODY_BYTES + 10);
  expect((await post("/v1/agents", { ...listing, summary: big })).status).toBe(413);
  expect((await post("/v1/publish/lint", { agentMd: AGENT_MD, pad: big })).status).toBe(200);
  expect((await post("/v1/publish/lint", { agentMd: AGENT_MD, pad: "a".repeat(2 * 1024 * 1024) })).status).toBe(413);
});
