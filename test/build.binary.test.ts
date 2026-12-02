import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MONACO_PREFIX, monacoHandler } from "../src/api/monaco.assets.ts";
import { buildBinary, MONACO_OUT, outfileFor, writeMonaco } from "../scripts/build.ts";

const at = (name: string) => new Request(`http://x${MONACO_PREFIX}${name}`);

describe("embedded Monaco bundle (monacoHandler with a directory)", () => {
  const dir = mkdtempSync(join(tmpdir(), "market-monaco-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "prompt.monaco.js"), "export {};");
  writeFileSync(join(dir, "chunk-abcd1234.js"), "x");
  writeFileSync(join(dir, "sub", "secret.txt"), "no");
  const serve = monacoHandler(dir);

  test("serves files from the directory with type and cache headers", async () => {
    const entry = await serve(at("prompt.monaco.js"));
    expect(entry.status).toBe(200);
    expect(entry.headers.get("content-type")).toContain("javascript");
    expect(entry.headers.get("cache-control")).toBe("no-cache");
    expect(await entry.text()).toBe("export {};");
    expect((await serve(at("chunk-abcd1234.js"))).headers.get("cache-control")).toContain("immutable");
  });

  test("missing files and anything that is not a flat file name are 404", async () => {
    expect((await serve(at("nope.js"))).status).toBe(404);
    expect((await serve(at("sub/secret.txt"))).status).toBe(404);
    expect((await serve(at("..%2Fpackage.json"))).status).toBe(404);
    expect((await serve(at(""))).status).toBe(404);
  });
});

test("outfileFor names host and target binaries", () => {
  expect(outfileFor()).toBe(join("dist", "agent-market"));
  expect(outfileFor("bun-linux-arm64")).toBe(join("dist", "agent-market-linux-arm64"));
  expect(outfileFor("bun-windows-x64")).toBe(join("dist", "agent-market-windows-x64.exe"));
});

// Slow (builds Monaco and compiles a ~60 MB binary): opt in with BUILD_BINARY_TEST=1.
test.skipIf(!Bun.env.BUILD_BINARY_TEST)("the compiled binary runs with no source tree", async () => {
  const dir = mkdtempSync(join(tmpdir(), "market-bin-"));
  try {
    const bin = join(dir, "agent-market");
    await writeMonaco(MONACO_OUT);
    await buildBinary(bin);
    const v = Bun.spawnSync([bin, "--version"]);
    expect(v.stdout.toString().trim()).toMatch(/^\d+\.\d+\.\d+/);
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const proc = Bun.spawn([bin], { cwd: dir, env: { PATH: Bun.env.PATH, PORT: String(port) }, stdout: "ignore", stderr: "ignore" });
    try {
      const base = `http://localhost:${port}`;
      for (let i = 0; i < 50 && !(await fetch(`${base}/setup`).then((r) => r.ok, () => false)); i++) await Bun.sleep(100);
      expect((await fetch(`${base}/setup`)).status).toBe(200);
      expect((await fetch(`${base}/v1/agents`)).status).toBe(200);
      expect((await fetch(`${base}${MONACO_PREFIX}prompt.monaco.js`)).status).toBe(200);
    } finally {
      proc.kill();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
