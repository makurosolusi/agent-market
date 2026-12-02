import type { Database } from "bun:sqlite";
import { approveQueueItem, createAgent, listPending, openDb, publishVersion, upsertGithubUser, type Agent, type NewVersion, type User } from "../src/db/index.ts";

// test-only helpers; a fresh in-memory DB per call
export const freshDb = (): Database => openDb(":memory:");

let n = 0;
export function user(db: Database, handle: string): User {
  return upsertGithubUser(db, { githubId: ++n, handle });
}

export function agent(db: Database, authorId: number, slug: string, over: Partial<Parameters<typeof createAgent>[1]> = {}): Agent {
  return createAgent(db, { authorId, slug, title: `Title ${slug}`, summary: `Summary of ${slug}`, category: "review", tags: ["react", "a11y"], license: "MIT", ...over });
}

export function version(agentId: number, v: string, over: Partial<NewVersion> = {}): NewVersion {
  return { agentId, version: v, body: `body ${v}`, sha256: "a".repeat(64), size: 10, tools: ["Read"], signature: "sig", keyId: "k1", createdAt: "2026-07-01T00:00:00Z", ...over };
}

/** Publish 3 versions, approve them (author acts as moderator), then publish `v` so it lists directly. */
export function publishListed(db: Database, a: Agent, v = "1.0.0"): void {
  for (let i = 0; i < 3; i++) publishVersion(db, version(a.id, `0.0.${i}`));
  for (const q of listPending(db, { limit: 50 }).items) if (q.agentId === a.id) approveQueueItem(db, q.id, a.authorId);
  publishVersion(db, version(a.id, v));
}
