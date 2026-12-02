/**
 * Market signing keys. Prints the public key only; the private key goes to a 0600 file outside the repo.
 * Usage: bun scripts/keys.ts generate [--out <file>] [--key-id <id>]
 *        bun scripts/keys.ts rotate --from <old file> [--out <new file>] [--key-id <id>]
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { generateKey, KEY_FILE_ENV, rotateKey } from "../src/signing/key.store.ts";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
const keyDir = join(homedir(), ".agent-market", "keys");
const stamp = new Date().toISOString().slice(0, 10);

try {
  let entry, out;
  if (cmd === "generate") {
    out = flag("out") ?? join(keyDir, `market-${stamp}.json`);
    entry = await generateKey(out, flag("key-id"));
  } else if (cmd === "rotate") {
    const from = flag("from");
    if (!from) throw new Error("rotate needs --from <current key file>");
    out = flag("out") ?? join(keyDir, `market-${stamp}-rotated.json`);
    entry = await rotateKey(from, out, flag("key-id"));
  } else {
    throw new Error("usage: bun scripts/keys.ts generate|rotate [--from f] [--out f] [--key-id id]");
  }
  console.log(JSON.stringify({ keyId: entry.keyId, publicKey: entry.publicKey, validFrom: entry.validFrom, rotatedFrom: entry.rotatedFrom, file: out }, null, 2));
  console.log(`Point ${KEY_FILE_ENV} at the file. Back it up; it is the only copy of the private key.`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
