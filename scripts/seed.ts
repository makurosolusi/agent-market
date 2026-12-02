/**
 * Imports agent packages and writes signed manifests to an output dir (A1 repositories plug in via ManifestSink later).
 * Usage: bun scripts/seed.ts <packages dir> [--out <dir>]   (key from MARKET_SIGNING_KEY_FILE)
 * Output: <out>/<author>/<slug>/<version>.manifest.json
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadSigner } from "../src/signing/key.store.ts";
import { importTree } from "../src/signing/package.import.ts";

const dir = process.argv[2];
const oi = process.argv.indexOf("--out");
const out = oi > 0 ? process.argv[oi + 1]! : "out/seed";
if (!dir) { console.error("usage: bun scripts/seed.ts <packages dir> [--out <dir>]"); process.exit(1); }

try {
  const n = await importTree(dir, await loadSigner(), async (a) => {
    const target = join(out, a.manifest.id);
    mkdirSync(target, { recursive: true });
    await Bun.write(join(target, `${a.manifest.version}.manifest.json`), `${JSON.stringify(a.manifest, null, 2)}\n`);
  });
  console.log(`signed ${n} manifests into ${out}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
