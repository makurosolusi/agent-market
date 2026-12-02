/**
 * The market signing key: generate, rotate, load. The private key lives only in this file's closures;
 * callers get a `Signer` that signs but never exposes key bytes. Nothing here prints or logs key material.
 * Key file (JSON, mode 0600, outside the repo): `{ pkcs8: base64, chain: SigningKey[] }`; the last chain entry is the active key.
 */
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  exportPublicKey, signKeyRotation, signManifest, verifyKeyRotation,
} from "../contract/contract.signature.ts";
import { SIGNING_ALG, type SignedManifest, type SigningKey, type VersionManifest } from "../contract/contract.types.ts";

/** File name of the key the server generates next to its database when no key env var is set. */
export const DEFAULT_KEY_FILE = "signing-key.json";

/** Env var holding the path of the key file. */
export const KEY_FILE_ENV = "MARKET_SIGNING_KEY_FILE";
/** Env var holding the key file's JSON itself (for secret managers); used when no file path is set. */
export const KEY_JSON_ENV = "MARKET_SIGNING_KEY_JSON";

interface KeyFile { pkcs8: string; chain: SigningKey[] }

export interface Signer {
  keyId: string;
  /** Public key chain, oldest first; each entry after the first is vouched for by its predecessor. */
  chain: SigningKey[];
  signManifest(m: Omit<VersionManifest, "keyId">): Promise<SignedManifest>;
  /** Detached base64 signature over arbitrary canonical bytes (index, revocation list). */
  signBytes(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
}

async function newPair(): Promise<{ priv: CryptoKey; pkcs8: string; publicKey: string }> {
  const pair = (await crypto.subtle.generateKey(SIGNING_ALG, true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  return { priv: pair.privateKey, pkcs8, publicKey: await exportPublicKey(pair.privateKey) };
}

const importPkcs8 = (pkcs8: string) =>
  crypto.subtle.importKey("pkcs8", Buffer.from(pkcs8, "base64"), SIGNING_ALG, true, ["sign"]);

async function writeKeyFile(path: string, file: KeyFile): Promise<void> {
  if (existsSync(path)) throw new Error(`writeKeyFile: ${path} already exists, refusing to overwrite a key`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  await Bun.write(path, `${JSON.stringify(file, null, 2)}\n`);
  chmodSync(path, 0o600);
}

const defaultKeyId = () => `mk-${new Date().toISOString().slice(0, 7)}-${Buffer.from(crypto.getRandomValues(new Uint8Array(3))).toString("hex")}`;

/** Creates the first key and writes it to `path`. Returns the public entry only. */
export async function generateKey(path: string, keyId = defaultKeyId(), now = new Date()): Promise<SigningKey> {
  const { pkcs8, publicKey } = await newPair();
  const entry: SigningKey = { keyId, alg: SIGNING_ALG, publicKey, validFrom: now.toISOString().replace(/\.\d+Z$/, "Z") };
  await writeKeyFile(path, { pkcs8, chain: [entry] });
  return entry;
}

/** Creates a successor of the key in `oldPath`, signed by it, and writes it (with the extended chain) to `newPath`. */
export async function rotateKey(oldPath: string, newPath: string, keyId = defaultKeyId(), now = new Date()): Promise<SigningKey> {
  const old = await readKeyFile(oldPath);
  const oldPriv = await importPkcs8(old.pkcs8);
  const { pkcs8, publicKey } = await newPair();
  const entry: SigningKey = {
    keyId, alg: SIGNING_ALG, publicKey, validFrom: now.toISOString().replace(/\.\d+Z$/, "Z"),
    rotatedFrom: old.chain.at(-1)!.keyId,
  };
  entry.rotationSig = await signKeyRotation(entry, oldPriv);
  await writeKeyFile(newPath, { pkcs8, chain: [...old.chain, entry] });
  return entry;
}

/** True when every entry after the first verifies against its predecessor. */
export async function verifyKeyChain(chain: SigningKey[]): Promise<boolean> {
  for (let i = 1; i < chain.length; i++) if (!(await verifyKeyRotation(chain[i]!, chain[i - 1]!))) return false;
  return chain.length > 0;
}

function parseKeyFile(text: string, source: string): KeyFile {
  let v: KeyFile;
  try { v = JSON.parse(text); } catch (e) { throw new Error(`key file ${source}: not valid JSON (${(e as Error).message})`); }
  if (typeof v?.pkcs8 !== "string" || !Array.isArray(v.chain) || v.chain.length === 0) throw new Error(`key file ${source}: expected { pkcs8, chain[] }`);
  return v;
}

async function readKeyFile(path: string): Promise<KeyFile> {
  const f = Bun.file(path);
  if (!(await f.exists())) throw new Error(`key file ${path}: not found`);
  return parseKeyFile(await f.text(), path);
}

/** Builds a Signer from key file contents; checks the private key matches the chain's active public key and the chain verifies. */
async function toSigner(file: KeyFile, source: string): Promise<Signer> {
  const priv = await importPkcs8(file.pkcs8);
  const active = file.chain.at(-1)!;
  if ((await exportPublicKey(priv)) !== active.publicKey) throw new Error(`key file ${source}: private key does not match active key ${active.keyId}`);
  if (!(await verifyKeyChain(file.chain))) throw new Error(`key file ${source}: rotation chain does not verify`);
  return {
    keyId: active.keyId,
    chain: file.chain,
    signManifest: (m) => signManifest({ ...m, keyId: active.keyId }, priv),
    signBytes: async (bytes) => Buffer.from(await crypto.subtle.sign(SIGNING_ALG, priv, bytes)).toString("base64"),
  };
}

/** Loads the signer from `MARKET_SIGNING_KEY_FILE` (path) or `MARKET_SIGNING_KEY_JSON`. Throws, naming the vars, when neither is set. */
export async function loadSigner(env: Record<string, string | undefined> = process.env): Promise<Signer> {
  const path = env[KEY_FILE_ENV];
  if (path) return toSigner(await readKeyFile(path), path);
  const json = env[KEY_JSON_ENV];
  if (json) return toSigner(parseKeyFile(json, KEY_JSON_ENV), KEY_JSON_ENV);
  throw new Error(`loadSigner: set ${KEY_FILE_ENV} (path) or ${KEY_JSON_ENV}; create a key with: bun scripts/keys.ts generate`);
}

/** Like loadSigner, but with neither env var set it uses `defaultPath`, generating the key there (0600) on first run. */
export async function loadOrCreateSigner(env: Record<string, string | undefined>, defaultPath: string): Promise<Signer> {
  if (env[KEY_FILE_ENV] || env[KEY_JSON_ENV]) return loadSigner(env);
  if (!existsSync(defaultPath)) await generateKey(defaultPath);
  return loadSigner({ [KEY_FILE_ENV]: defaultPath });
}

/** Short, human-comparable fingerprint of a base64 public key: first 128 bits of its SHA-256, hex in groups of 4. */
export const keyFingerprint = (publicKey: string): string =>
  new Bun.CryptoHasher("sha256").update(Buffer.from(publicKey, "base64")).digest("hex").slice(0, 32).match(/.{4}/g)!.join(":");
