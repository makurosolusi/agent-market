import { describe, expect, test } from "bun:test";
import {
  canonicalManifestBytes, checkAgentFile, exportPublicKey, sha256Hex, signManifest, verifyManifestSignature,
} from "../src/contract/contract.signature.ts";
import type { VersionManifest } from "../src/contract/contract.types.ts";
import { fixturePrivateKey } from "../scripts/fixtures.ts";

const md = "---\nname: demo\ndescription: Demo agent for tests.\ntools: Read\n---\n\nYou read.\n"; // test-only
const manifest: VersionManifest = {
  id: "acme/demo", version: "1.0.0", sha256: sha256Hex(md), size: Buffer.byteLength(md),
  tools: ["Read"], createdAt: "2026-07-01T00:00:00Z", keyId: "test-2026-a",
};

describe("manifest signature", () => {
  test("canonical bytes are compact JSON in the fixed key order, ignoring extra fields", () => {
    const shuffled = { signature: "x", keyId: manifest.keyId, createdAt: manifest.createdAt, tools: manifest.tools, size: manifest.size, sha256: manifest.sha256, version: manifest.version, id: manifest.id };
    const text = new TextDecoder().decode(canonicalManifestBytes(shuffled));
    expect(text).toBe(`{"id":"acme/demo","version":"1.0.0","sha256":"${manifest.sha256}","size":${manifest.size},"tools":["Read"],"createdAt":"2026-07-01T00:00:00Z","keyId":"test-2026-a"}`);
  });

  test("round-trip: sign then verify with the matching public key", async () => {
    const priv = await fixturePrivateKey("test-2026-a");
    const signed = await signManifest(manifest, priv);
    expect(await verifyManifestSignature(signed, await exportPublicKey(priv))).toBe(true);
  });

  test("signing is deterministic", async () => {
    const priv = await fixturePrivateKey("test-2026-a");
    expect((await signManifest(manifest, priv)).signature).toBe((await signManifest(manifest, priv)).signature);
  });

  test("any signed field change, or another key, fails verification", async () => {
    const priv = await fixturePrivateKey("test-2026-a");
    const pub = await exportPublicKey(priv);
    const signed = await signManifest(manifest, priv);
    expect(await verifyManifestSignature({ ...signed, tools: ["Read", "Bash"] }, pub)).toBe(false);
    expect(await verifyManifestSignature({ ...signed, size: signed.size + 1 }, pub)).toBe(false);
    expect(await verifyManifestSignature({ ...signed, version: "1.0.1" }, pub)).toBe(false);
    expect(await verifyManifestSignature(signed, await exportPublicKey(await fixturePrivateKey("test-2026-b")))).toBe(false);
  });
});

describe("checkAgentFile", () => {
  const bytes = new TextEncoder().encode(md);
  test("accepts the exact bytes", () => expect(checkAgentFile(manifest, bytes)).toEqual({ ok: true }));
  test("one flipped byte fails on sha256", () => {
    const flipped = bytes.slice();
    flipped[flipped.length - 2]! ^= 1;
    expect(checkAgentFile(manifest, flipped)).toEqual({ ok: false, reason: "sha256" });
  });
  test("extra bytes fail on size", () => {
    expect(checkAgentFile(manifest, new TextEncoder().encode(`${md} `))).toEqual({ ok: false, reason: "size" });
  });
});
