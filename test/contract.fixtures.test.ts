import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  checkAgentFile, verifyIndexSignature, verifyKeyRotation, verifyManifestSignature,
} from "../src/contract/contract.signature.ts";
import {
  parseAgentDetail, parseAgentList, parseError, parseIndex, parseMarketJson, parseSignedManifest, parseWellKnown,
} from "../src/contract/contract.validate.ts";
import { buildFixtures, FIXTURES_DIR, type FixtureCase } from "../scripts/fixtures.ts";

const read = (path: string) => Bun.file(join(FIXTURES_DIR, path));
const readJson = (path: string) => read(path).json() as Promise<unknown>;
const allCases = ((await readJson("cases.json")) as { kind?: string; id: string; version: string; keyId: string; expect: FixtureCase }[]).filter((c) => c.kind !== "pack");
const cases = allCases.filter((c) => c.expect !== "bad-index-signature");
const wellKnown = parseWellKnown(await readJson("api/.well-known/agent-market.json"));

/** What a client concludes about one fixture agent, using only contract functions. */
async function verdict(c: (typeof cases)[number]): Promise<FixtureCase> {
  const m = parseSignedManifest(await readJson(`api/v1/agents/${c.id}/versions/${c.version}.json`));
  const key = wellKnown.signingKeys.find((k) => k.keyId === m.keyId);
  if (!key || !(await verifyManifestSignature(m, key.publicKey))) return "bad-signature";
  const file = await read(`api/v1/agents/${c.id}/versions/${c.version}/file`).bytes();
  if (!checkAgentFile(m, file).ok) return "sha256-mismatch";
  const index = parseIndex(await readJson("api/v1/index.json"));
  const ixKey = wellKnown.signingKeys.find((k) => k.keyId === index.keyId);
  if (!ixKey || !(await verifyIndexSignature(index, ixKey.publicKey))) return "bad-index-signature";
  if (index.revoked.some((r) => r.id === c.id && (r.version === null || r.version === c.version))) return "revoked";
  return "ok";
}

describe("fixtures", () => {
  test("committed fixtures match the generator byte for byte (no drift)", async () => {
    const built = await buildFixtures();
    const onDisk = (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: FIXTURES_DIR, dot: true }))).sort();
    expect(onDisk).toEqual(Object.keys(built).sort());
    for (const [path, body] of Object.entries(built)) expect(await read(path).text()).toBe(body);
  });

  test("cover 3 valid agents, 1 tampered, 1 bad signature, 1 revoked", () => {
    const counts = Object.groupBy(cases, (c) => c.expect);
    expect(counts.ok?.length).toBe(3);
    expect(counts["sha256-mismatch"]?.length).toBe(1);
    expect(counts["bad-signature"]?.length).toBe(1);
    expect(counts.revoked?.length).toBe(1);
  });

  test("served index is signed; the tampered copy (revocations emptied) is rejected", async () => {
    const c = allCases.find((x) => x.expect === "bad-index-signature")!;
    const good = parseIndex(await readJson("api/v1/index.json"));
    const bad = parseIndex(await readJson("api/v1/index.tampered.json"));
    const key = wellKnown.signingKeys.find((k) => k.keyId === c.keyId)!;
    expect(good.keyId).toBe(c.keyId);
    expect(await verifyIndexSignature(good, key.publicKey)).toBe(true);
    expect(good.revoked.length).toBeGreaterThan(0);
    expect(await verifyIndexSignature(bad, key.publicKey)).toBe(false);
    expect(await verifyIndexSignature({ ...good, signature: undefined, keyId: undefined }, key.publicKey)).toBe(false);
  });

  test("index signature and keyId must come together", () => {
    const { keyId: _k, ...noKey } = parseIndex(JSON.parse(JSON.stringify({ etag: "e", changed: [], revoked: [], signature: Buffer.alloc(64).toString("base64"), keyId: "a" })));
    expect(() => parseIndex(noKey)).toThrow("come together");
    expect(parseIndex({ etag: "e", changed: [], revoked: [] }).signature).toBeUndefined();
  });

  for (const c of cases) {
    test(`${c.id}@${c.version} verifies as ${c.expect}`, async () => {
      expect(await verdict(c)).toBe(c.expect);
    });
  }

  test("tampered file keeps the signed size, so only the sha256 check catches it", async () => {
    const c = cases.find((x) => x.expect === "sha256-mismatch")!;
    const m = parseSignedManifest(await readJson(`api/v1/agents/${c.id}/versions/${c.version}.json`));
    const file = await read(`api/v1/agents/${c.id}/versions/${c.version}/file`).bytes();
    expect(checkAgentFile(m, file)).toEqual({ ok: false, reason: "sha256" });
  });

  test("rotated key is vouched for by the key it replaces", async () => {
    const [a, b] = wellKnown.signingKeys;
    expect(b?.rotatedFrom).toBe(a!.keyId);
    expect(await verifyKeyRotation(b!, a!)).toBe(true);
    expect(await verifyKeyRotation({ ...b!, validFrom: "2030-01-01T00:00:00Z" }, a!)).toBe(false);
    expect(await verifyKeyRotation(b!, b!)).toBe(false);
  });

  test("every package market.json validates and declares the agent.md tools", async () => {
    for (const c of cases) {
      const market = parseMarketJson(await readJson(`packages/${c.id}/market.json`));
      const md = await read(`packages/${c.id}/agent.md`).text();
      expect(market.id).toBe(c.id);
      expect(md).toContain(`tools: ${market.requires.tools.join(", ")}\n`);
    }
  });

  test("every routed JSON response validates with its parser", async () => {
    const routes = (await readJson("routes.json")) as Record<string, string>;
    const parserFor = (route: string) =>
      route.includes("/.well-known/") ? parseWellKnown
        : route.startsWith("GET /v1/agents?") ? parseAgentList
        : route === "GET /v1/index" ? parseIndex
        : route.endsWith("/missing") ? parseError
        : /\/versions\/[^/]+$/.test(route) ? parseSignedManifest
        : parseAgentDetail;
    const jsonRoutes = Object.entries(routes).filter(([route]) => !route.endsWith("/file") && !route.includes("/v1/packs"));
    expect(jsonRoutes.length).toBe(Object.keys(routes).filter((r) => !r.includes("/v1/packs")).length - cases.length);
    for (const [route, path] of jsonRoutes) {
      const data = await readJson(path);
      expect(() => parserFor(route)(data)).not.toThrow();
    }
  });

  test("list pages chain through nextCursor and stay under the page cap", async () => {
    const p1 = parseAgentList(await readJson("api/v1/agents.json"));
    const p2 = parseAgentList(await readJson("api/v1/agents.page2.json"));
    expect(p1.nextCursor).not.toBeNull();
    expect(p2.nextCursor).toBeNull();
    expect([...p1.items, ...p2.items].map((i) => i.id).sort()).toEqual(cases.map((c) => c.id).sort());
  });
});
