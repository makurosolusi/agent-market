import { describe, expect, test } from "bun:test";
import { assertBundle, assertBundlePath, assertTextContent } from "../src/contract/contract.bundle.ts";
import {
  canonicalManifestBytes, checkBundleFile, exportPublicKey, sha256Hex, signManifest, verifyManifestSignature,
} from "../src/contract/contract.signature.ts";
import { MAX_AGENT_FILE_BYTES, MAX_BUNDLE_FILES, type BundleFile, type VersionManifest } from "../src/contract/contract.types.ts";
import { parseSignedManifest } from "../src/contract/contract.validate.ts";
import { fixturePrivateKey } from "../scripts/fixtures.ts";

const md = "---\nname: demo\ndescription: Demo agent for tests.\ntools: Read\n---\n\nYou read.\n"; // test-only
const base: VersionManifest = {
  id: "acme/demo", version: "1.0.0", sha256: sha256Hex(md), size: Buffer.byteLength(md),
  tools: ["Read"], createdAt: "2026-07-01T00:00:00Z", keyId: "test-2026-a",
};
const f = (path: string, body = "x", mode: BundleFile["mode"] = "0644"): BundleFile => ({ path, size: body.length, sha256: sha256Hex(body), mode });
const skill = f("SKILL.md", "# skill");
const text = (m: VersionManifest) => new TextDecoder().decode(canonicalManifestBytes(m));

describe("bundle signature", () => {
  test("a manifest without files (or with an empty list) keeps the legacy bytes and signature", async () => {
    const legacy = `{"id":"acme/demo","version":"1.0.0","sha256":"${base.sha256}","size":${base.size},"tools":["Read"],"createdAt":"2026-07-01T00:00:00Z","keyId":"test-2026-a"}`;
    expect(text(base)).toBe(legacy);
    expect(text({ ...base, files: [] })).toBe(legacy);
    const priv = await fixturePrivateKey("test-2026-a");
    const signed = await signManifest({ ...base, files: [] }, priv);
    expect("files" in signed).toBe(false);
    expect(await verifyManifestSignature(signed, await exportPublicKey(priv))).toBe(true);
  });

  test("files change the bytes, are sorted, and the signature covers their sha", async () => {
    const a = f("scripts/a.js"), b = f("references/b.md");
    const sorted = text({ ...base, files: [b, skill, a] });
    expect(sorted).toBe(text({ ...base, files: [skill, a, b] }));
    expect(sorted).not.toBe(text(base));
    expect(sorted.endsWith(`"files":[{"path":"SKILL.md","size":7,"sha256":"${skill.sha256}","mode":"0644"},{"path":"references/b.md","size":1,"sha256":"${b.sha256}","mode":"0644"},{"path":"scripts/a.js","size":1,"sha256":"${a.sha256}","mode":"0644"}]}`)).toBe(true);
    const priv = await fixturePrivateKey("test-2026-a");
    const pub = await exportPublicKey(priv);
    const signed = await signManifest({ ...base, files: [a, skill] }, priv);
    expect(await verifyManifestSignature(signed, pub)).toBe(true);
    const tampered = { ...signed, files: signed.files!.map((x) => (x.path === "scripts/a.js" ? { ...x, sha256: sha256Hex("evil") } : x)) };
    expect(await verifyManifestSignature(tampered, pub)).toBe(false);
    expect(await verifyManifestSignature({ ...signed, files: undefined }, pub)).toBe(false); // old client view
  });

  test("parseSignedManifest keeps and sorts files", async () => {
    const signed = await signManifest({ ...base, files: [f("scripts/a.js"), skill] }, await fixturePrivateKey("test-2026-a"));
    expect(parseSignedManifest(JSON.parse(JSON.stringify(signed))).files?.map((x) => x.path)).toEqual(["SKILL.md", "scripts/a.js"]);
    expect(() => parseSignedManifest({ ...signed, files: [f("scripts/a.js")] })).toThrow(/SKILL\.md is required/);
    expect(() => parseSignedManifest({ ...signed, files: [f("../x.md")] })).toThrow();
  });
});

describe("assertBundlePath", () => {
  test.each(["SKILL.md", "LICENSE", "LICENSE.md", "LICENSE.txt", "scripts/shot.mjs", "references/a/b/c.md", "assets/Logo.SVG"])("accepts %s", (p) => {
    expect(() => assertBundlePath(p)).not.toThrow();
  });
  test.each([
    "../x.md", "scripts/../x.md", "scripts/.hidden.js", ".env", "scripts\\a.js", "/etc/a.md", "scripts//a.js", "scripts/", "",
    "scripts/CON.js", "scripts/aux", "scripts/nul.txt", "scripts/com1.js", "scripts/LPT9.md",
    "scripts/a.exe", "scripts/noext", "scripts/a.js.", "scripts/a b.js", "scripts/é.js",
    "scripts/a/b/c/d.js", "src/a.js", "README.md", "skill.md", "LICENSE.exe", "LICENSE.sh", "LICENSE.mjs", "LICENSE.html", "LICENSE-evil.md",
    `scripts/${"a".repeat(200)}.js`,
  ])("rejects %j", (p) => {
    expect(() => assertBundlePath(p)).toThrow();
  });
});

describe("assertBundle", () => {
  test("accepts a minimal bundle", () => expect(() => assertBundle([skill, f("scripts/a.sh", "x", "0755")])).not.toThrow());
  test("rejects case collisions, missing SKILL.md, bad mode, size and count caps", () => {
    expect(() => assertBundle([skill, f("scripts/a.js"), f("scripts/A.js")])).toThrow(/duplicate/);
    expect(() => assertBundle([f("scripts/a.js")])).toThrow(/SKILL\.md/);
    expect(() => assertBundle([skill, { ...f("scripts/a.js"), mode: "0777" as "0644" }])).toThrow(/mode/);
    expect(() => assertBundle([skill, { ...f("scripts/a.js"), size: MAX_AGENT_FILE_BYTES + 1 }])).toThrow(/size/);
    const big = (n: number) => ({ ...f(`assets/f${n}.txt`), size: MAX_AGENT_FILE_BYTES });
    expect(() => assertBundle([skill, ...[0, 1, 2, 3].map(big)])).toThrow(/total/);
    const many = Array.from({ length: MAX_BUNDLE_FILES }, (_, i) => f(`assets/f${i}.txt`));
    expect(() => assertBundle([skill, ...many])).toThrow(/at most/);
    expect(() => assertBundle([skill, ...many.slice(1)])).not.toThrow();
  });
});

describe("assertTextContent", () => {
  test("accepts UTF-8, rejects NUL and invalid UTF-8", () => {
    expect(() => assertTextContent(new TextEncoder().encode("héllo\n"))).not.toThrow();
    expect(() => assertTextContent(new Uint8Array([0x61, 0x00]))).toThrow(/NUL/);
    expect(() => assertTextContent(new Uint8Array([0xff, 0xfe, 0x41]))).toThrow(/UTF-8/);
  });
});

describe("checkBundleFile", () => {
  const bytes = new TextEncoder().encode("hello");
  const entry = f("scripts/a.js", "hello");
  test("ok, wrong size, wrong sha", () => {
    expect(checkBundleFile(entry, bytes)).toEqual({ ok: true });
    expect(checkBundleFile(entry, new TextEncoder().encode("hello!"))).toEqual({ ok: false, reason: "size" });
    expect(checkBundleFile(entry, new TextEncoder().encode("hellp"))).toEqual({ ok: false, reason: "sha256" });
  });
});
