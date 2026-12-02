import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { generateKey, KEY_FILE_ENV, loadSigner } from "../src/signing/key.store.ts";
import { seedTree } from "../src/signing/db.seed.ts";
import { verifyManifestSignature } from "../src/contract/contract.signature.ts";
import { startMarket } from "./api.fixture.ts";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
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
