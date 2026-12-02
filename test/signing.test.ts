import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalIndexBytes, canonicalManifestBytes, verifyIndexSignature, verifyManifestSignature } from "../src/contract/contract.signature.ts";
import type { IndexResponse, SignedManifest } from "../src/contract/contract.types.ts";
import { generateKey, KEY_FILE_ENV, loadSigner, rotateKey, verifyKeyChain } from "../src/signing/key.store.ts";
import { signIndex } from "../src/signing/manifest.sign.ts";
import { frontmatterTools, importTree } from "../src/signing/package.import.ts";

const tmp = mkdtempSync(join(tmpdir(), "signing-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const fixture = <T>(p: string): T => JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", p), "utf8"));
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

async function signerAt(name: string) {
  const path = join(tmp, name);
  await generateKey(path, `k-${name}`);
  return { path, signer: await loadSigner({ [KEY_FILE_ENV]: path }) };
}

describe("manifest signing", () => {
  test("canonical bytes of a fixture manifest match the contract layout", () => {
    const m = fixture<SignedManifest>("api/v1/agents/acme/code-reviewer/versions/1.0.0.json");
    expect(dec(canonicalManifestBytes(m))).toBe(
      `{"id":"${m.id}","version":"${m.version}","sha256":"${m.sha256}","size":${m.size},"tools":${JSON.stringify(m.tools)},"createdAt":"${m.createdAt}","keyId":"${m.keyId}"}`,
    );
  });

  test("signs and verifies; one-byte change to manifest fails; keyId is the signer's", async () => {
    const { signer } = await signerAt("a");
    const base = { id: "acme/x", version: "1.0.0", sha256: "ab".repeat(32), size: 10, tools: ["Read"], createdAt: "2026-07-01T00:00:00Z" };
    const signed = await signer.signManifest(base);
    const pub = signer.chain[0]!.publicKey;
    expect(signed.keyId).toBe("k-a");
    expect(await verifyManifestSignature(signed, pub)).toBe(true);
    expect(await verifyManifestSignature({ ...signed, sha256: `ac${signed.sha256.slice(2)}` }, pub)).toBe(false);
    const sig = Buffer.from(signed.signature, "base64");
    sig[10]! ^= 1;
    expect(await verifyManifestSignature({ ...signed, signature: sig.toString("base64") }, pub)).toBe(false);
  });
});

describe("keys", () => {
  test("rotation chain verifies; tampered link or foreign key fails", async () => {
    const { path } = await signerAt("r1");
    const next = join(tmp, "r2");
    const entry = await rotateKey(path, next, "k-r2");
    expect(entry.rotatedFrom).toBe("k-r1");
    const signer = await loadSigner({ [KEY_FILE_ENV]: next });
    expect(signer.chain.map((k) => k.keyId)).toEqual(["k-r1", "k-r2"]);
    expect(await verifyKeyChain(signer.chain)).toBe(true);
    const evil = (await signerAt("evil")).signer.chain[0]!;
    expect(await verifyKeyChain([signer.chain[0]!, { ...signer.chain[1]!, publicKey: evil.publicKey }])).toBe(false);
    expect(await verifyKeyChain([evil, signer.chain[1]!])).toBe(false);
  });

  test("key file is 0600, never overwritten, and loadSigner names the env vars when unset", async () => {
    const { path } = await signerAt("perm");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    await expect(generateKey(path)).rejects.toThrow("already exists");
    await expect(loadSigner({})).rejects.toThrow(KEY_FILE_ENV);
  });

  test("keys CLI prints the public key and never the private one", async () => {
    const out = join(tmp, "cli-key.json");
    const gen = Bun.spawnSync(["bun", join(import.meta.dir, "..", "scripts", "keys.ts"), "generate", "--out", out]);
    const rot = Bun.spawnSync(["bun", join(import.meta.dir, "..", "scripts", "keys.ts"), "rotate", "--from", out, "--out", join(tmp, "cli-key2.json")]);
    const pkcs8 = JSON.parse(readFileSync(out, "utf8")).pkcs8 as string;
    const pkcs8b = JSON.parse(readFileSync(join(tmp, "cli-key2.json"), "utf8")).pkcs8 as string;
    for (const r of [gen, rot]) {
      expect(r.exitCode).toBe(0);
      const text = r.stdout.toString() + r.stderr.toString();
      expect(text).toContain("publicKey");
      expect(text).not.toContain(pkcs8);
      expect(text).not.toContain(pkcs8b);
      expect(text).not.toContain("pkcs8");
    }
  });
});

describe("index signing", () => {
  const ix: IndexResponse = {
    etag: "\"e1\"", changed: [{ id: "acme/x", latestVersion: "1.0.0", updatedAt: "2026-07-01T00:00:00Z" }],
    revoked: [{ id: "acme/y", version: null, reason: "bad", at: "2026-07-02T00:00:00Z" }],
  };
  test("canonical bytes are compact with fixed order; signature verifies; revocation tamper fails", async () => {
    expect(dec(canonicalIndexBytes(ix))).toBe(
      '{"etag":"\\"e1\\"","changed":[{"id":"acme/x","latestVersion":"1.0.0","updatedAt":"2026-07-01T00:00:00Z"}],"revoked":[{"id":"acme/y","version":null,"reason":"bad","at":"2026-07-02T00:00:00Z"}]}',
    );
    const { signer } = await signerAt("ix");
    const signed = await signIndex(ix, signer);
    const pub = signer.chain[0]!.publicKey;
    expect(signed.keyId).toBe("k-ix");
    expect(await verifyIndexSignature(signed, pub)).toBe(true);
    expect(await verifyIndexSignature({ ...signed, revoked: [] }, pub)).toBe(false);
  });
});

describe("package import", () => {
  test("frontmatterTools reads comma and list forms", () => {
    expect(frontmatterTools("---\nname: a\ntools: Read, Grep\n---\nx")).toEqual(["Read", "Grep"]);
    expect(frontmatterTools("---\ntools:\n  - Read\n  - Bash\n---\nx")).toEqual(["Read", "Bash"]);
    expect(() => frontmatterTools("---\nname: a\n---\nx")).toThrow("no tools");
  });

  test("seeds the contract fixture packages: sha256/size/tools equal the fixture manifests, signatures verify", async () => {
    const { signer } = await signerAt("seed");
    const got: SignedManifest[] = [];
    const n = await importTree(join(import.meta.dir, "..", "fixtures", "packages"), signer, (a) => void got.push(a.manifest));
    expect(n).toBe(6);
    for (const m of got) {
      const ref = fixture<SignedManifest>(`api/v1/agents/${m.id}/versions/${m.version}.json`);
      expect({ sha256: m.sha256, size: m.size, tools: m.tools }).toEqual({ sha256: ref.sha256, size: ref.size, tools: ref.tools });
      expect(await verifyManifestSignature(m, signer.chain[0]!.publicKey)).toBe(true);
    }
  });
});
