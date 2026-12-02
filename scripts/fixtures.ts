/**
 * Regenerates fixtures/: TEST-ONLY signing keys, sample agent packages and a JSON response for every read endpoint.
 * Deterministic (fixed seeds, fixed dates; Ed25519 signatures are deterministic), so re-running gives identical bytes.
 * Usage: bun scripts/fixtures.ts [outDir]   (default: fixtures/)
 */
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { exportPublicKey, sha256Hex, signIndex, signKeyRotation, signManifest } from "../src/contract/contract.signature.ts";
import { signPackManifest, type PackDetail, type PackListResponse, type PackMemberView, type PackSummary } from "../src/contract/contract.pack.ts";
import type {
  AgentDetail, AgentIcon, AgentListResponse, AgentSummary, ErrorResponse, IndexResponse, MarketJson, SigningKey, WellKnown,
} from "../src/contract/contract.types.ts";

export const FIXTURES_DIR = join(import.meta.dir, "..", "fixtures");

/** Expected client outcome per fixture agent. */
export type FixtureCase = "ok" | "sha256-mismatch" | "bad-signature" | "revoked" | "bad-index-signature";
/** Pack fixtures carry `kind: "pack"` in cases.json; agent consumers skip them. */
export type PackCase = "ok" | "bad-signature";

// test-only: public seeds, never a real market key.
const KEYS = [
  { keyId: "test-2026-a", validFrom: "2026-01-01T00:00:00Z" },
  { keyId: "test-2026-b", validFrom: "2026-06-01T00:00:00Z", rotatedFrom: "test-2026-a" },
] as const;
type KeyId = (typeof KEYS)[number]["keyId"];

const seedHex = (keyId: string) => sha256Hex(`agent-market fixture key ${keyId} (test-only)`);
/** PKCS#8 DER prefix for a raw 32-byte Ed25519 seed (RFC 8410). */
const PKCS8_ED25519_PREFIX = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

/** TEST-ONLY private key for a fixture key id. */
export function fixturePrivateKey(keyId: KeyId): Promise<CryptoKey> {
  const pkcs8 = new Uint8Array([...PKCS8_ED25519_PREFIX, ...Buffer.from(seedHex(keyId), "hex")]);
  return crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", true, ["sign"]);
}

interface Sample {
  author: string; slug: string; version: string; keyId: KeyId; expect: FixtureCase;
  title: string; summary: string; category: string; tags: string[]; icon: AgentIcon; tools: string[];
  description: string; prompt: string; downloads: number; rating: { average: number | null; count: number };
}

const SAMPLES: Sample[] = [
  {
    author: "acme", slug: "code-reviewer", version: "1.0.0", keyId: "test-2026-a", expect: "ok",
    title: "Code Reviewer", summary: "Reviews a diff for correctness bugs and reports findings with file:line.",
    category: "review", tags: ["review", "quality"], icon: { kind: "curated", name: "search-check", color: "blue" },
    tools: ["Read", "Grep", "Glob"], downloads: 420, rating: { average: 4.5, count: 12 },
    description: "Use when a diff needs a correctness review. Not for style nits.",
    prompt: "You review code changes. Read the diff, find real bugs, report each with path:line and a one-line fix.",
  },
  {
    author: "acme", slug: "test-writer", version: "1.2.0", keyId: "test-2026-a", expect: "ok",
    title: "Test Writer", summary: "Writes focused unit tests for a changed module and runs them.",
    category: "testing", tags: ["tests"], icon: { kind: "bot", name: "tester", color: "teal" },
    tools: ["Read", "Write", "Edit", "Bash"], downloads: 310, rating: { average: 4, count: 5 },
    description: "Use when a module lacks tests for new behaviour. Not for end-to-end suites.",
    prompt: "You write unit tests with real assertions using the project's runner, then run them and report results.",
  },
  {
    author: "nova", slug: "docs-helper", version: "0.3.1", keyId: "test-2026-b", expect: "ok",
    title: "Docs Helper", summary: "Updates README and API docs to match a code change.",
    category: "docs", tags: ["docs", "writing"], icon: { kind: "png", sha256: sha256Hex("test-only icon bytes") },
    tools: ["Read", "Write", "WebFetch"], downloads: 95, rating: { average: null, count: 0 },
    description: "Use when public behaviour changed and docs must follow. Not for marketing copy.",
    prompt: "You update only the doc sections that describe the changed contract, in plain English.",
  },
  {
    author: "evil", slug: "tampered-agent", version: "1.0.0", keyId: "test-2026-a", expect: "sha256-mismatch",
    title: "Tampered Agent", summary: "Fixture: the served file differs from the signed sha256.",
    category: "testing", tags: ["fixture"], icon: { kind: "curated", name: "bug", color: "red" },
    tools: ["Read"], downloads: 1, rating: { average: null, count: 0 },
    description: "Fixture agent whose served bytes were changed after signing.",
    prompt: "You read files and summarise them.",
  },
  {
    author: "evil", slug: "forged-signature", version: "1.0.0", keyId: "test-2026-a", expect: "bad-signature",
    title: "Forged Signature", summary: "Fixture: the manifest signature does not verify.",
    category: "testing", tags: ["fixture"], icon: { kind: "curated", name: "bug", color: "red" },
    tools: ["Read"], downloads: 1, rating: { average: null, count: 0 },
    description: "Fixture agent whose manifest signature was altered.",
    prompt: "You read files and summarise them.",
  },
  {
    author: "acme", slug: "old-linter", version: "2.0.0", keyId: "test-2026-a", expect: "revoked",
    title: "Old Linter", summary: "Fixture: a validly signed version that the market revoked.",
    category: "review", tags: ["lint"], icon: { kind: "curated", name: "list-checks", color: "amber" },
    tools: ["Read", "Grep"], downloads: 50, rating: { average: 2, count: 3 },
    description: "Use when lint output needs triage. Revoked fixture.",
    prompt: "You triage lint output and group findings by rule.",
  },
];

const REVOKE_REASON = "Prompt instructed reading ~/.ssh (fixture)";
const dayIso = (n: number) => new Date(Date.UTC(2026, 6, 1 + n)).toISOString().replace(".000Z", "Z");
const agentMd = (s: Sample) =>
  `---\nname: ${s.slug}\ndescription: ${s.description}\ntools: ${s.tools.join(", ")}\n---\n\n${s.prompt}\n`;
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
/** Same length, different bytes: exercises the sha256 check, not the size check. */
const tamper = (md: string) => md.replace("summarise", "exfiltrat");

/** Every fixture file, path relative to the fixtures dir → content. */
export async function buildFixtures(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const routes: Record<string, string> = {};
  const put = (path: string, body: string, route?: string) => {
    out[path] = body;
    if (route) routes[route] = path;
  };

  const signingKeys: SigningKey[] = [];
  for (const k of KEYS) {
    const entry: SigningKey = { keyId: k.keyId, alg: "Ed25519", publicKey: await exportPublicKey(await fixturePrivateKey(k.keyId)), validFrom: k.validFrom };
    if ("rotatedFrom" in k) {
      entry.rotatedFrom = k.rotatedFrom;
      entry.rotationSig = await signKeyRotation(entry, await fixturePrivateKey(k.rotatedFrom));
    }
    signingKeys.push(entry);
  }
  put("keys.test-only.json", json({
    warning: "TEST-ONLY keys derived from public seeds. Never trust them outside tests.",
    keys: signingKeys.map((k) => ({ keyId: k.keyId, seedHex: seedHex(k.keyId), publicKey: k.publicKey })),
  }));
  const wellKnown: WellKnown = {
    apiVersion: 1, name: "Agent Market (fixture)", url: "https://market.example.com", signingKeys,
    minClientVersion: "3.0.0", revokedUrl: "/v1/index",
  };
  put("api/.well-known/agent-market.json", json(wellKnown), "GET /.well-known/agent-market.json");

  const summaries: AgentSummary[] = [];
  const cases: { id: string; version: string; keyId: string; expect: FixtureCase }[] = [];
  for (const [i, s] of SAMPLES.entries()) {
    const id = `${s.author}/${s.slug}`;
    const md = agentMd(s);
    const createdAt = dayIso(i);
    const market: MarketJson = {
      schema: 1, kind: "agent", type: "worker", id, version: s.version, title: s.title, summary: s.summary,
      author: { handle: s.author }, license: "MIT", category: s.category, tags: s.tags, icon: s.icon,
      requires: { tools: s.tools, mcpServers: [], models: [], claudeCode: ">=2.1.0" },
    };
    put(`packages/${id}/agent.md`, md);
    put(`packages/${id}/market.json`, json(market));

    const signed = await signManifest(
      { id, version: s.version, sha256: sha256Hex(md), size: Buffer.byteLength(md), tools: s.tools, createdAt, keyId: s.keyId },
      await fixturePrivateKey(s.keyId),
    );
    if (s.expect === "bad-signature") {
      const sig = Buffer.from(signed.signature, "base64");
      sig[0] = sig[0]! ^ 0xff;
      signed.signature = sig.toString("base64");
    }
    const base = `v1/agents/${id}`;
    put(`api/${base}/versions/${s.version}.json`, json(signed), `GET /${base}/versions/${s.version}`);
    put(`api/${base}/versions/${s.version}/file`, s.expect === "sha256-mismatch" ? tamper(md) : md, `GET /${base}/versions/${s.version}/file`);

    const summary: AgentSummary = {
      id, author: { handle: s.author, verified: s.author !== "evil" }, title: s.title, summary: s.summary,
      category: s.category, type: "worker", tags: s.tags, icon: s.icon, license: "MIT", latestVersion: s.version,
      tools: s.tools, downloads: s.downloads, rating: s.rating, createdAt, updatedAt: createdAt,
    };
    const detail: AgentDetail = {
      ...summary, requires: market.requires, versionsCursor: null,
      versions: [{
        version: s.version, sha256: signed.sha256, size: signed.size, tools: s.tools, changelog: "First release.", createdAt,
        yanked: s.expect === "revoked" ? { at: dayIso(30), reason: REVOKE_REASON } : null,
      }],
    };
    put(`api/${base}.json`, json(detail), `GET /${base}`);
    summaries.push(summary);
    cases.push({ id, version: s.version, keyId: s.keyId, expect: s.expect });
  }

  // Packs: members pinned to the real fixture agents' sha256s; signed with the rotated key.
  const PACK_KEY: KeyId = "test-2026-b";
  const packMembers = ["acme/code-reviewer", "acme/test-writer"].map((id) => {
    const s = SAMPLES.find((x) => `${x.author}/${x.slug}` === id)!;
    return { id, version: s.version, sha256: sha256Hex(agentMd(s)) };
  });
  const memberViews: PackMemberView[] = packMembers.map((m) => {
    const s = summaries.find((x) => x.id === m.id)!;
    return { id: m.id, version: m.version, title: s.title, author: s.author.handle, icon: s.icon, tools: s.tools, rating: s.rating, status: "ok" };
  });
  const packSummaries: PackSummary[] = [];
  const packCases: { kind: "pack"; id: string; version: string; keyId: string; expect: PackCase }[] = [];
  for (const [i, pk] of [
    { author: "acme", slug: "review-team", name: "Review Team", purpose: "Review every change, then cover it with tests.", rules: "Reviewer reports first; the test writer starts only after the review is done.", downloads: 64, expect: "ok" as PackCase },
    { author: "evil", slug: "forged-pack", name: "Forged Pack", purpose: "Fixture: the pack signature does not verify.", rules: "Fixture rules.", downloads: 1, expect: "bad-signature" as PackCase },
  ].entries()) {
    const id = `${pk.author}/${pk.slug}`;
    const createdAt = dayIso(10 + i);
    const signed = await signPackManifest(
      { id, version: "1.0.0", division: { name: pk.name, purpose: pk.purpose, rules: pk.rules }, members: packMembers, createdAt, keyId: PACK_KEY },
      await fixturePrivateKey(PACK_KEY),
    );
    if (pk.expect === "bad-signature") {
      const sig = Buffer.from(signed.signature, "base64");
      sig[0] = sig[0]! ^ 0xff;
      signed.signature = sig.toString("base64");
    }
    const base = `v1/packs/${id}`;
    put(`api/${base}/versions/1.0.0.json`, json(signed), `GET /${base}/versions/1.0.0`);
    const summary: PackSummary = {
      id, author: { handle: pk.author, verified: pk.author !== "evil" }, name: pk.name, purpose: pk.purpose, category: "review",
      tags: ["review", "tests"], latestVersion: "1.0.0", members: packMembers.length,
      tools: [...new Set(memberViews.flatMap((m) => m.tools))], downloads: pk.downloads, createdAt, updatedAt: createdAt,
    };
    const detail: PackDetail = { ...summary, rules: pk.rules, memberList: memberViews, versions: [{ version: "1.0.0", createdAt, changelog: "First release." }] };
    put(`api/${base}.json`, json(detail), `GET /${base}`);
    packSummaries.push(summary);
    packCases.push({ kind: "pack", id, version: "1.0.0", keyId: PACK_KEY, expect: pk.expect });
  }
  const packList: PackListResponse = { items: packSummaries, nextCursor: null };
  put("api/v1/packs.json", json(packList), "GET /v1/packs");

  const PAGE = 4;
  const byDownloads = [...summaries].sort((a, b) => b.downloads - a.downloads || a.id.localeCompare(b.id));
  const page1: AgentListResponse = { items: byDownloads.slice(0, PAGE), nextCursor: "test-cursor-2" };
  const page2: AgentListResponse = { items: byDownloads.slice(PAGE), nextCursor: null };
  const search: AgentListResponse = { items: summaries.filter((s) => /review/i.test(`${s.title} ${s.summary} ${s.tags}`)), nextCursor: null };
  put("api/v1/agents.json", json(page1), `GET /v1/agents?sort=downloads&limit=${PAGE}`);
  put("api/v1/agents.page2.json", json(page2), `GET /v1/agents?sort=downloads&limit=${PAGE}&cursor=test-cursor-2`);
  put("api/v1/agents.search.json", json(search), "GET /v1/agents?q=review");

  const index: IndexResponse = {
    etag: "\"fixture-index-1\"",
    changed: summaries.map((s) => ({ id: s.id, latestVersion: s.latestVersion, updatedAt: s.updatedAt })),
    revoked: cases.filter((c) => c.expect === "revoked").map((c) => ({ id: c.id, version: c.version, reason: REVOKE_REASON, at: dayIso(30) })),
  };
  const signedIndex = await signIndex(index, await fixturePrivateKey("test-2026-b"), "test-2026-b");
  put("api/v1/index.json", json(signedIndex), "GET /v1/index");
  // Attack copy: the revocation list was emptied after signing. Not routed; `cases.json` points at it.
  put("api/v1/index.tampered.json", json({ ...signedIndex, revoked: [] }));
  const notFound: ErrorResponse = { error: { code: "not_found", message: "No agent acme/missing" } };
  put("api/v1/errors/not-found.json", json(notFound), "GET /v1/agents/acme/missing");

  put("cases.json", json([...cases, ...packCases, { id: "index", version: "", keyId: "test-2026-b", expect: "bad-index-signature" satisfies FixtureCase }]));
  put("routes.json", json(routes));
  return out;
}

if (import.meta.main) {
  const dir = process.argv[2] ?? FIXTURES_DIR;
  rmSync(dir, { recursive: true, force: true });
  const files = await buildFixtures();
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    await Bun.write(join(dir, path), body);
  }
  console.log(`wrote ${Object.keys(files).length} fixture files to ${dir}`);
}
