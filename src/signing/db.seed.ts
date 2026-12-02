/** Seeds a market database from agent packages: creates the author and agent, stores the signed version and lists it. */
import type { Database } from "bun:sqlite";
import { approveQueueItem, createAgent, getAgent, getUserByHandle, listPending, publishVersion, upsertGithubUser } from "../db/index.ts";
import type { Signer } from "./key.store.ts";
import { importTree, type ImportedAgent } from "./package.import.ts";

const SEED_GITHUB_ID_SPAN = 2 ** 31;

/** Stores one imported package; a version already in the DB is skipped so re-running the seed is safe. */
export function seedAgent(db: Database, a: ImportedAgent): void {
  const { market, manifest, agentMd } = a;
  // ponytail: seed authors get a negative GitHub id derived from the handle so they never collide with real accounts; a real login later gets its own row.
  const author = getUserByHandle(db, market.author.handle)
    ?? upsertGithubUser(db, { githubId: -1 - (Number(Bun.hash(market.author.handle)) % SEED_GITHUB_ID_SPAN), handle: market.author.handle });
  const slug = market.id.split("/")[1]!;
  const agent = getAgent(db, author.handle, slug) ?? createAgent(db, {
    authorId: author.id, slug, title: market.title, summary: market.summary, category: market.category, tags: market.tags, license: market.license,
    iconKind: market.icon.kind, iconRef: market.icon.kind === "png" ? market.icon.sha256 : `${market.icon.name}:${market.icon.color}`,
    homepage: market.homepage ?? null, repository: market.repository ?? null,
  });
  if (db.query("SELECT 1 FROM agent_versions WHERE agent_id = ? AND version = ?").get(agent.id, market.version)) return;
  publishVersion(db, {
    agentId: agent.id, version: market.version, body: agentMd, sha256: manifest.sha256, size: manifest.size, tools: manifest.tools,
    requires: market.requires, changelog: market.changelog ?? "", signature: manifest.signature, keyId: manifest.keyId, createdAt: manifest.createdAt,
  });
  // Local seed data skips the review queue: the author approves their own first versions.
  for (const q of listPending(db, { limit: 50 }).items) if (q.agentId === agent.id) approveQueueItem(db, q.id, author.id);
}

/** Seeds every package under `dir`. Returns the number of packages processed. */
export const seedTree = (db: Database, dir: string, signer: Signer): Promise<number> => importTree(dir, signer, (a) => seedAgent(db, a));
