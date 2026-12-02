import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { generateKey, KEY_FILE_ENV, loadSigner } from "../src/signing/key.store.ts";
import { seedTree } from "../src/signing/db.seed.ts";
import { verifyManifestSignature } from "../src/contract/contract.signature.ts";
import { startMarket } from "./api.fixture.ts";
import { join } from "node:path";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";

const PACKAGES = join(import.meta.dir, "..", "fixtures", "packages");

describe("seed into the database", () => {
  test("seeded agents are listed by /v1/agents with signed versions, and re-seeding is a no-op", async () => {
    const m = await startMarket();
    try {
      const keyPath = join(mkdtempSync(join(tmpdir(), "seed-key-")), "key.json");
      await generateKey(keyPath, "seed-test");
      const signer = await loadSigner({ [KEY_FILE_ENV]: keyPath });
      const total = readdirSync(PACKAGES).flatMap((a) => readdirSync(join(PACKAGES, a))).length;
      expect(await seedTree(m.db, PACKAGES, signer)).toBe(total);
      expect(await seedTree(m.db, PACKAGES, signer)).toBe(total);

      const list = (await (await m.get("/v1/agents?limit=50")).json()) as { items: { id: string }[] };
      const ids = list.items.map((i) => i.id);
      expect(ids).toContain("acme/code-reviewer");
      expect(ids).toContain("nova/docs-helper");

      const v = (await (await m.get("/v1/agents/acme/code-reviewer/versions/1.0.0")).json()) as Parameters<typeof verifyManifestSignature>[0];
      expect(await verifyManifestSignature(v, signer.chain[0]!.publicKey)).toBe(true);
    } finally {
      m.stop();
    }
  });
});

describe("scripts/seed.ts without env", () => {
  test("signs with <db dir>/signing-key.json (created 0600) and the server's key is reused on the next run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "seed-noenv-"));
    const db = join(dir, "data", "market.db");
    const run = () => Bun.spawnSync(["bun", join(import.meta.dir, "..", "scripts", "seed.ts"), PACKAGES, "--db", db], { env: { PATH: Bun.env.PATH }, cwd: dir });
    const first = run();
    expect(first.exitCode).toBe(0);
    expect(first.stdout.toString()).toContain(`into ${db}`);
    const keyPath = join(dir, "data", "signing-key.json");
    expect(statSync(keyPath).mode & 0o777).toBe(0o600);
    const before = await Bun.file(keyPath).text();
    expect(run().exitCode).toBe(0);
    expect(await Bun.file(keyPath).text()).toBe(before);
  });
});
