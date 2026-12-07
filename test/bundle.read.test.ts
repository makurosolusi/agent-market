import { afterAll, beforeAll, expect, test } from "bun:test";
import { verifyManifestSignature } from "../src/contract/contract.signature.ts";
import type { AgentDetail, AgentListResponse, SignedManifest } from "../src/contract/contract.types.ts";
import { getAgent } from "../src/db/index.ts";
import { startMarket, type Market } from "./api.fixture.ts";
import { approveAll, bundle, publish, shooter } from "./bundle.fixture.ts";

let m: Market;
const base = "/v1/agents/alice/shooter/versions/1.0.0";
beforeAll(async () => {
  m = await startMarket();
  const a = shooter(m.db);
  await publish(m.db, m.signer, a, "1.0.0", bundle(), { staff: true });
  approveAll(m.db, a);
});
afterAll(() => m.stop());

test("the manifest carries signed files and verifies with the contract", async () => {
  const man = (await (await m.get(base)).json()) as SignedManifest;
  expect(man.files?.map((f) => f.path)).toEqual(["SKILL.md", "scripts/shot.mjs"]);
  const key = m.signer.chain.find((k) => k.keyId === man.keyId)!.publicKey;
  expect(await verifyManifestSignature(man, key)).toBe(true);
});

test("detail has files and hasCode, the version entry has files, the card has hasCode", async () => {
  const d = (await (await m.get("/v1/agents/alice/shooter")).json()) as AgentDetail;
  expect(d.hasCode).toBe(true);
  expect(d.files).toHaveLength(2);
  expect(d.versions[0]!.files).toHaveLength(2);
  const list = (await (await m.get("/v1/agents")).json()) as AgentListResponse;
  expect(list.items.find((i) => i.id === "alice/shooter")!.hasCode).toBe(true);
  expect(list.items.find((i) => i.id === "alice/shooter")!.files).toBeUndefined();
});

test("the file route serves text/plain, nosniff, immutable, and counts no download", async () => {
  const r = await m.get(`${base}/files/scripts/shot.mjs`);
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect(r.headers.get("cache-control")).toContain("immutable");
  expect(await r.text()).toBe("export const shot = (u) => u;\n");
  const a = getAgent(m.db, "alice", "shooter")!;
  expect((m.db.query("SELECT count(*) AS n FROM downloads_daily WHERE agent_id = ?").get(a.id) as { n: number }).n).toBe(0);
});

test("unknown files, versions and traversal answer 404", async () => {
  for (const p of [`${base}/files/scripts/none.mjs`, `${base}/files/../SKILL.md`, `${base}/files/%2e%2e/%2e%2e/etc/passwd`, `${base}/files/scripts%2F..%2FSKILL.md`, `${base}/files/`, "/v1/agents/alice/shooter/versions/9.9.9/files/SKILL.md"]) {
    expect((await m.get(p)).status).toBe(404);
  }
});

test("single-file agents keep their old shape", async () => {
  const a = shooter(m.db, "bob");
  await publish(m.db, m.signer, a, "1.0.0", undefined, { staff: true });
  const d = (await (await m.get("/v1/agents/bob/shooter")).json()) as AgentDetail;
  expect("hasCode" in d || "files" in d).toBe(false);
  const man = (await (await m.get("/v1/agents/bob/shooter/versions/1.0.0")).json()) as SignedManifest;
  expect("files" in man).toBe(false);
});
