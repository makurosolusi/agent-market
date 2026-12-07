import { describe, expect, test } from "bun:test";
import { verifyManifestSignature, sha256Hex } from "../src/contract/contract.signature.ts";
import { MIGRATIONS } from "../src/db/db.schema.ts";
import { getVersion, getVersionFile, getVersionFiles } from "../src/db/index.ts";
import { lintBundle } from "../src/publish/bundle.lint.ts";
import { scanCode } from "../src/publish/code.scan.ts";
import { approveAll, bundle, publish, shooter, skillMd, SHOT_SCRIPT, testSigner } from "./bundle.fixture.ts";
import { freshDb } from "./db.fixture.ts";
import { GOOD } from "./publish.sample.ts";

const signer = await testSigner();
const agentInfo = { name: "shooter", skills: ["shooter"], tools: ["Read", "Bash"] };
const f = (path: string, content: string, mode = "0644") => ({ path, content, mode });
const codes = (files: ReturnType<typeof f>[], agent = agentInfo) => lintBundle(files, agent).issues.map((i) => i.code);

describe("migration and triggers", () => {
  test("the bundle migration can run twice and its triggers block update and delete", async () => {
    const db = freshDb();
    db.run(MIGRATIONS[MIGRATIONS.length - 1] as string);
    const a = shooter(db);
    const out = await publish(db, signer, a, "1.0.0", bundle());
    if (!out.ok) throw new Error(out.error.message);
    const id = out.result.version.id;
    expect(() => db.run("UPDATE agent_version_files SET body = 'x' WHERE version_id = ?", [id])).toThrow(/immutable/);
    expect(() => db.run("DELETE FROM agent_version_files WHERE version_id = ?", [id])).toThrow(/immutable/);
    expect(() => db.run("INSERT INTO agent_version_files VALUES (?, 'x.md', 'a', 1, '0600', 'b')", [id])).toThrow();
  });
});

describe("publishing a bundle", () => {
  test("stores the files, signs the manifest with them and it verifies", async () => {
    const db = freshDb();
    const a = shooter(db);
    const out = await publish(db, signer, a, "1.0.0", bundle());
    if (!out.ok) throw new Error(out.error.message);
    const v = out.result.version;
    const files = getVersionFiles(db, v.id);
    expect(files.map((x) => x.path)).toEqual(["SKILL.md", "scripts/shot.mjs"]);
    expect(files[1]).toEqual({ path: "scripts/shot.mjs", size: SHOT_SCRIPT.length, sha256: sha256Hex(SHOT_SCRIPT), mode: "0755" });
    expect(getVersionFile(db, v.id, "scripts/shot.mjs")!.body).toBe(SHOT_SCRIPT);
    const stored = getVersion(db, a.id, "1.0.0", true)!;
    const manifest = { id: `${a.authorHandle}/shooter`, version: "1.0.0", sha256: stored.sha256, size: stored.size, tools: stored.tools, createdAt: stored.createdAt, keyId: stored.keyId, files, signature: stored.signature };
    expect(await verifyManifestSignature(manifest, await publicKeyOf())).toBe(true);
    expect(await verifyManifestSignature({ ...manifest, files: [files[0]!] }, await publicKeyOf())).toBe(false);
  });

  test("a single-file publish is unchanged: no file rows, signature without files", async () => {
    const db = freshDb();
    const a = shooter(db);
    const out = await publish(db, signer, a, "1.0.0", undefined, { md: GOOD.replace("code-reviewer", "shooter") });
    if (!out.ok) throw new Error(out.error.message);
    expect(getVersionFiles(db, out.result.version.id)).toEqual([]);
    expect(out.result.queued).toBe(false);
    const s = out.result.version;
    const m = { id: `${a.authorHandle}/shooter`, version: "1.0.0", sha256: s.sha256, size: s.size, tools: s.tools, createdAt: s.createdAt, keyId: s.keyId, signature: s.signature };
    expect(await verifyManifestSignature(m, await publicKeyOf())).toBe(true);
  });

  test("a refused bundle writes nothing", async () => {
    const db = freshDb();
    const a = shooter(db);
    const out = await publish(db, signer, a, "1.0.0", bundle("const k = 'sk-ant-abcdefghijklmnopqrstuv';\n"));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.message).toContain("scripts/shot.mjs:1");
    expect(getVersion(db, a.id, "1.0.0", true)).toBeNull();
  });
});

describe("review reason contains-code", () => {
  test("queues when review is off, for the first code and for changed code only", async () => {
    const db = freshDb();
    const a = shooter(db);
    const v1 = await publish(db, signer, a, "1.0.0", bundle());
    expect(v1.ok && v1.result.queued && v1.result.reasons).toEqual(["contains-code"]);
    approveAll(db, a);
    const same = await publish(db, signer, a, "1.0.1", bundle());
    expect(same.ok && same.result.queued).toBe(false);
    const changed = await publish(db, signer, a, "1.0.2", bundle(`${SHOT_SCRIPT}export const x = 1;\n`));
    expect(changed.ok && changed.result.queued && changed.result.reasons).toContain("contains-code");
  });

  test("an unreviewed baseline does not count: identical code in a later version still queues", async () => {
    const db = freshDb();
    const a = shooter(db);
    await publish(db, signer, a, "1.0.0", bundle());
    const again = await publish(db, signer, a, "1.0.1", bundle());
    expect(again.ok && again.result.queued).toBe(true);
  });

  test("a docs-only bundle does not need code review; with review on the reason joins the others", async () => {
    const db = freshDb();
    const a = shooter(db);
    const docs = await publish(db, signer, a, "1.0.0", [f("SKILL.md", skillMd())]);
    expect(docs.ok && docs.result.queued).toBe(false);
    const on = await publish(db, signer, a, "1.0.1", bundle(), { requireReview: true });
    expect(on.ok && on.result.queued && on.result.reasons).toContain("contains-code");
  });

  test("staff are exempt", async () => {
    const db = freshDb();
    const a = shooter(db);
    const out = await publish(db, signer, a, "1.0.0", bundle(), { staff: true });
    expect(out.ok && out.result.queued).toBe(false);
  });
});

describe("bundle lint", () => {
  const skill = (extra: string, name = "shooter") => [f("SKILL.md", `---\nname: ${name}\ndescription: Takes screenshots.\n${extra}---\nBody\n`)];
  test("a valid bundle passes", () => expect(codes(bundle())).toEqual([]));
  test("name must equal the agent name", () => expect(codes(skill("", "other"))).toEqual(["skill_name"]));
  test("the agent must list the skill", () => expect(codes(bundle(), { ...agentInfo, skills: [] })).toEqual(["skill_not_listed"]));
  for (const key of ["allowed-tools: Bash", "hooks:\n  Stop: x", "context: fork", "agent: Explore", "disable-model-invocation: true"]) {
    test(`forbidden key ${key.split(":")[0]}`, () => expect(codes(skill(`${key}\n`))).toEqual(["skill_forbidden_key"]));
  }
  test("disable-model-invocation: false is fine", () => expect(codes(skill("disable-model-invocation: false\n"))).toEqual([]));
  test("shell blocks are refused with a line", () => {
    const r = lintBundle([f("SKILL.md", `${skillMd()}Now !\`rm -rf x\`\n`)], agentInfo);
    expect(r.issues.map((i) => [i.code, i.line])).toEqual([["skill_shell_block", 7]]);
  });
  test("bad paths, caps and binary content", () => {
    expect(codes([...bundle(), f("../x.md", "a")])).toEqual(["bad_bundle"]);
    expect(codes([...bundle(), f("scripts/a.exe", "a")])).toEqual(["bad_bundle"]);
    expect(codes([...bundle(), f("scripts/big.js", "a".repeat(256 * 1024 + 1))])).toEqual(["bad_bundle"]);
    expect(codes([...bundle(), f("scripts/a.js", "a\0b")])).toEqual(["bad_bundle"]);
    expect(codes([f("scripts/a.js", "x")])).toEqual(["bad_bundle"]);
  });
  test("scripts without Bash only warn", () => {
    const r = lintBundle(bundle(), { ...agentInfo, tools: ["Read"] });
    expect(r.issues).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });
});

describe("code scan", () => {
  test("blocks a secret and a long line with file:line", () => {
    const r = scanCode([{ path: "scripts/a.mjs", content: `ok\nconst k = "ghp_${"a".repeat(36)}";\n${"x".repeat(2001)}\n` }]);
    expect(r.findings.filter((x) => x.severity === "block").map((x) => [x.file, x.line, x.rule])).toEqual([["scripts/a.mjs", 2, "secret-key"], ["scripts/a.mjs", 3, "long-line"]]);
  });
  test("blocks hidden characters and private keys", () => {
    const r = scanCode([{ path: "SKILL.md", content: "a‮b\n-----BEGIN PRIVATE KEY-----\n" }]);
    expect(r.findings.map((x) => [x.line, x.rule])).toEqual([[1, "hidden-unicode"], [2, "private-key"]]);
  });
  test("a sha256 and a plain code file pass; urls, exec, eval and blobs warn", () => {
    expect(scanCode([{ path: "scripts/a.mjs", content: `const h = "${"ab12".repeat(16)}";\nfetch("https://github.com/x");\n` }]).verdict).toBe("pass");
    const w = scanCode([{ path: "scripts/a.mjs", content: `fetch("https://evil.example/x");\nimport "node:child_process";\neval(s);\nconst b="${"A".repeat(220)}";\n` }]);
    expect(w.findings.map((x) => x.rule)).toEqual(["url-not-allowlisted", "child-process", "dynamic-code", "base64-blob"]);
    expect(w.verdict).toBe("warn");
  });
  test("docs may mention exec or urls without a warning", () => {
    expect(scanCode([{ path: "references/a.md", content: "run exec( and see https://evil.example\n" }]).verdict).toBe("pass");
  });
});

const publicKeyOf = async (): Promise<string> => signer.chain.find((k) => k.keyId === signer.keyId)!.publicKey;
