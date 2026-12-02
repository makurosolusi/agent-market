import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { ContractError } from "../src/contract/contract.check.ts";
import {
  parseAgentList, parseError, parseIndex, parseMarketJson, parseSignedManifest, parseWellKnown,
} from "../src/contract/contract.validate.ts";
import { FIXTURES_DIR } from "../scripts/fixtures.ts";

const load = (path: string) => Bun.file(join(FIXTURES_DIR, path)).json() as Promise<Record<string, any>>;
const market = await load("packages/acme/code-reviewer/market.json");
const manifest = await load("api/v1/agents/acme/code-reviewer/versions/1.0.0.json");
const wellKnown = await load("api/.well-known/agent-market.json");

/** Asserts `fn` throws a ContractError whose message names `path`. */
function rejects(fn: () => unknown, path: string) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ContractError);
    expect((e as ContractError).path).toBe(path);
    return;
  }
  throw new Error(`expected a ContractError at ${path}, nothing was thrown`);
}

describe("parseMarketJson", () => {
  test("drops unknown fields (additive changes are ignored, never passed through)", () => {
    const parsed = parseMarketJson({ ...market, futureField: 1 }) as unknown as Record<string, unknown>;
    expect(parsed.futureField).toBeUndefined();
    expect(parsed.id).toBe("acme/code-reviewer");
  });
  test("requires a non-empty tools list", () => {
    rejects(() => parseMarketJson({ ...market, requires: { ...market.requires, tools: [] } }), "market.json.requires.tools");
    rejects(() => parseMarketJson({ ...market, requires: { mcpServers: [], models: [] } }), "market.json.requires.tools");
  });
  test("refuses a missing licence, a manager type and an id from another author", () => {
    rejects(() => parseMarketJson({ ...market, license: "NONE" }), "market.json.license");
    rejects(() => parseMarketJson({ ...market, type: "manager" }), "market.json.type");
    rejects(() => parseMarketJson({ ...market, id: "other/code-reviewer" }), "market.json.id");
  });
  test("refuses path tricks in the id", () => {
    for (const id of ["acme/../x", "acme/a/b", "Acme/x", "acme/x:y", "acme/"]) rejects(() => parseMarketJson({ ...market, id }), "market.json.id");
  });
});

describe("parseSignedManifest", () => {
  test("accepts the fixture", () => expect(parseSignedManifest(manifest).sha256).toBe(manifest.sha256));
  test("rejects a bad sha256, oversize file, bad date and short signature", () => {
    rejects(() => parseSignedManifest({ ...manifest, sha256: "ABC" }), "manifest.sha256");
    rejects(() => parseSignedManifest({ ...manifest, size: 256 * 1024 + 1 }), "manifest.size");
    rejects(() => parseSignedManifest({ ...manifest, createdAt: "2026-13-45T00:00:00Z" }), "manifest.createdAt");
    rejects(() => parseSignedManifest({ ...manifest, signature: "AAAA" }), "manifest.signature");
  });
});

describe("parseWellKnown", () => {
  test("refuses another apiVersion", () => rejects(() => parseWellKnown({ ...wellKnown, apiVersion: 2 }), "well-known.apiVersion"));
  test("refuses a rotated key without its rotation signature", () => {
    const [a, b] = wellKnown.signingKeys;
    rejects(() => parseWellKnown({ ...wellKnown, signingKeys: [a, { ...b, rotationSig: undefined }] }), "well-known.signingKeys[1]");
  });
  test("refuses a public key of the wrong length", () => {
    rejects(() => parseWellKnown({ ...wellKnown, signingKeys: [{ ...wellKnown.signingKeys[0], publicKey: "AAAA" }] }), "well-known.signingKeys[0].publicKey");
  });
});

describe("list, index and error", () => {
  test("list caps a page at 50 items", async () => {
    const list = await load("api/v1/agents.json");
    rejects(() => parseAgentList({ items: Array(51).fill(list.items[0]), nextCursor: null }), "agents.items");
  });
  test("index revoked entry may target the whole agent", async () => {
    const index = await load("api/v1/index.json");
    const parsed = parseIndex({ ...index, revoked: [{ ...index.revoked[0], version: null }] });
    expect(parsed.revoked[0]?.version).toBeNull();
  });
  test("error body needs a snake_case code", () => {
    rejects(() => parseError({ error: { code: "Not Found", message: "x" } }), "error.error.code");
  });
});
