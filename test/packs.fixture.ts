import { issueToken } from "../src/auth/api.token.ts";
import { archiveAgent, yankVersion } from "../src/db/index.ts";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";

// test-only helpers shared by the pack tests
export const BODY = "---\nname: bot\ntools: Read, Grep\n---\nbody\n";

export interface PackWorld { m: Market; tok: Record<string, string>; call: (who: string | null, method: string, path: string, body?: unknown) => Promise<Response> }

/** A market with ann's bots a1..a3, bob's listed bot "other" and bob's unlisted bot "hidden"; tokens for ann, bob and eve. */
export async function packWorld(): Promise<PackWorld> {
  const m = await startMarket();
  for (const s of ["a1", "a2", "a3"]) await listedAgent(m.db, m.signer, "ann", s, `${BODY}${s}\n`);
  await listedAgent(m.db, m.signer, "bob", "other", `${BODY}other\n`);
  await listedAgent(m.db, m.signer, "bob", "hidden", `${BODY}hidden\n`);
  m.db.run("UPDATE agents SET status = 'unlisted' WHERE slug = 'hidden'");
  user(m.db, "eve");
  const tok: Record<string, string> = {};
  for (const h of ["ann", "bob", "eve"]) tok[h] = issueToken(m.store, (m.db.query("SELECT id FROM users WHERE handle = ?").get(h) as { id: number }).id, "t", ["publish"], Date.now()).token;
  const call: PackWorld["call"] = (who, method, path, body) =>
    m.get(path, { method, headers: { ...(who ? { authorization: `Bearer ${tok[who]}` } : {}), "content-type": "application/json", "x-install-id": "inst-1" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { m, tok, call };
}

export const pack = (over: Record<string, unknown> = {}) => ({
  slug: "review-team", name: "Review team", purpose: "Reviews and tests pull requests", rules: "Be kind.", category: "review", tags: ["review"],
  version: "1.0.0", members: [{ id: "ann/a1", version: "1.0.0" }, { id: "bob/other", version: "1.0.0" }], ...over,
});

export const agentRef = (m: Market, slug: string) => (m.db.query("SELECT id FROM agents WHERE slug = ?").get(slug) as { id: number }).id;
export const yank = (m: Market, slug: string) => yankVersion(m.db, { agentId: agentRef(m, slug), version: "1.0.0", actorId: 1, reason: "bad" });
export const archive = (m: Market, slug: string) => archiveAgent(m.db, agentRef(m, slug), 1);
