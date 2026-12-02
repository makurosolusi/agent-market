/**
 * Imports agent packages (`<dir>/<author>/<slug>/{agent.md,market.json}`), signs them and either
 * - inserts them into the market database (default; `--db <path>`, else MARKET_DB_PATH, else data/market.db), or
 * - writes signed manifest files with `--out <dir>` (<out>/<author>/<slug>/<version>.manifest.json).
 * Usage: bun scripts/seed.ts <packages dir> [--db <path> | --out <dir>]
 * Key: MARKET_SIGNING_KEY_FILE / _JSON when set, else the server's key next to the database (<db dir>/signing-key.json, created if missing).
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDb } from "../src/db/index.ts";
import { seedTree } from "../src/signing/db.seed.ts";
import { DEFAULT_KEY_FILE, loadOrCreateSigner } from "../src/signing/key.store.ts";
import { importTree } from "../src/signing/package.import.ts";

const DEFAULT_DB_PATH = `${Bun.env.DATA_DIR || "data"}/market.db`; // same default as src/server.ts
const dir = process.argv[2];
const flag = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
if (!dir) { console.error("usage: bun scripts/seed.ts <packages dir> [--db <path> | --out <dir>]"); process.exit(1); }

try {
  const out = flag("--out");
  const dbPath = flag("--db") ?? (Bun.env.MARKET_DB_PATH || DEFAULT_DB_PATH);
  const signer = await loadOrCreateSigner(Bun.env, join(dirname(dbPath), DEFAULT_KEY_FILE));
  if (out) {
    const n = await importTree(dir, signer, async (a) => {
      const target = join(out, a.manifest.id);
      mkdirSync(target, { recursive: true });
      await Bun.write(join(target, `${a.manifest.version}.manifest.json`), `${JSON.stringify(a.manifest, null, 2)}\n`);
    });
    console.log(`signed ${n} manifests into ${out}`);
  } else {
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = openDb(dbPath);
    console.log(`seeded ${await seedTree(db, dir, signer)} agents into ${dbPath}`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
