import type { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, fetchHandler, type AppDeps } from "../src/api/router.api.ts";
import { sha256Hex } from "../src/contract/contract.signature.ts";
import { approveQueueItem, createAgent, getUserByHandle, listPending, openDb, publishVersion, sqliteAuthStore } from "../src/db/index.ts";
import { generateKey, KEY_FILE_ENV, loadSigner, type Signer } from "../src/signing/key.store.ts";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { user } from "./db.fixture.ts";

export const ORIGIN = "https://market.test";

/** A real server on an ephemeral port with a temp DB and a freshly generated (test-only) signing key. */
export async function startMarket(over: Partial<AppDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "market-api-"));
  const db = openDb(join(dir, "market.db"));
  const keyPath = join(dir, "key.json");
  await generateKey(keyPath, "test-api-a");
  const signer = await loadSigner({ [KEY_FILE_ENV]: keyPath });
  const store = sqliteAuthStore(db);
  const auth = {
    cfg: { origin: ORIGIN, githubClientId: "cid", githubClientSecret: "sec", sessionTtlMs: 60_000 },
    store, fetch: async () => new Response("no network", { status: 500 }), limiter: tokenBucket(100, 60_000), ipSalt: () => "salt", now: Date.now,
  };
  const app = createApp({ db, signer, store, auth, info: { name: "Test Market", url: ORIGIN, minClientVersion: "3.0.0" }, ...over });
  const handler = fetchHandler(app);
  const server = Bun.serve({ port: 0, fetch: handler });
  const get = (path: string, init?: RequestInit) => fetch(`http://localhost:${server.port}${path}`, init);
  return { db, signer, store, server, get, stop: () => server.stop(true) };
}

export type Market = Awaited<ReturnType<typeof startMarket>>;

/** Creates a listed agent whose versions carry real market signatures (3 pre-versions satisfy the D10 queue). */
export async function listedAgent(db: Database, signer: Signer, handle: string, slug: string, body: string, version = "1.0.0", over: Partial<Parameters<typeof createAgent>[1]> = {}) {
  const author = getUserByHandle(db, handle) ?? user(db, handle);
  const a = createAgent(db, { authorId: author.id, slug, title: `Title ${slug}`, summary: `Summary of ${slug}`, category: "review", tags: ["react"], license: "MIT", ...over });
  const publish = async (v: string, text: string) => {
    const bytes = Buffer.from(text);
    const m = await signer.signManifest({ id: `${handle}/${slug}`, version: v, sha256: sha256Hex(bytes), size: bytes.length, tools: ["Read", "Grep"], createdAt: "2026-07-01T00:00:00Z" });
    return publishVersion(db, { agentId: a.id, version: v, body: text, sha256: m.sha256, size: m.size, tools: m.tools, signature: m.signature, keyId: m.keyId, createdAt: m.createdAt, requires: { tools: m.tools, mcpServers: [], models: [], claudeCode: ">=2.1.0" }, changelog: `notes ${v}` });
  };
  for (let i = 0; i < 3; i++) await publish(`0.0.${i}`, `old ${i}`);
  for (const q of listPending(db, { limit: 50 }).items) if (q.agentId === a.id) approveQueueItem(db, q.id, author.id);
  await publish(version, body);
  return { author, agent: a };
}
