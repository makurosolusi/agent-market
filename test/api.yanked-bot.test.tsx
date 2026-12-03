import { afterAll, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseAgentDetail } from "../src/contract/contract.validate.ts";
import { yankVersion } from "../src/db/index.ts";
import { AgentDetailView } from "../src/web/components/agent.detail.view.tsx";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";

let m: Market;
const ids = async (qs = "") => ((await (await m.get(`/v1/agents${qs}`)).json()) as { items: { id: string }[] }).items.map((i) => i.id).sort();
const yank = (slug: string, versions: string[]) => {
  const id = (m.db.query("SELECT id FROM agents WHERE slug = ?").get(slug) as { id: number }).id;
  for (const version of versions) yankVersion(m.db, { agentId: id, version, actorId: 1, reason: "bad" });
};

beforeAll(async () => {
  m = await startMarket();
  for (const s of ["alive", "half", "dead"]) await listedAgent(m.db, m.signer, "ann", s, `---\nname: ${s}\n---\n${s}\n`);
});
afterAll(() => m.stop());

test("a bot with every version yanked leaves the list and search; one with a version left stays", async () => {
  yank("half", ["1.0.0"]);
  yank("dead", ["0.0.0", "0.0.1", "0.0.2", "1.0.0"]);
  expect(await ids()).toEqual(["ann/alive", "ann/half"]);
  expect(await ids("?q=dead")).toEqual([]);
  expect(await ids("?q=half")).toEqual(["ann/half"]);
});

test("its page still opens and says there is no available version, with no hire panel", async () => {
  const res = await m.get("/v1/agents/ann/dead");
  expect(res.status).toBe(200);
  const agent = parseAgentDetail(await res.json());
  const html = renderToStaticMarkup(<AgentDetailView agent={agent} extras={{ reviews: [], comments: [], hirers: [] }} marketUrl="https://m.test" />);
  expect(html).toContain("no available version");
  expect(html).not.toContain("Hire in claude-manager");
  const ok = parseAgentDetail(await (await m.get("/v1/agents/ann/alive")).json());
  expect(renderToStaticMarkup(<AgentDetailView agent={ok} extras={{ reviews: [], comments: [], hirers: [] }} marketUrl="https://m.test" />)).not.toContain("no available version");
});
