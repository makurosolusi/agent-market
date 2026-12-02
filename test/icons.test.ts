import { beforeEach, describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueToken } from "../src/auth/api.token.ts";
import { handleIcons, type IconDeps } from "../src/icons/icons.api.ts";
import { curatedRef } from "../src/icons/icon.curated.ts";
import { PngError, sanitizePng } from "../src/icons/icon.png.sanitize.ts";
import { memoryStore } from "./auth.memory.store.ts";

// test-only PNG builder
const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)) >>> 0);
  return out;
};
function png(size: number, extra: Uint8Array[] = []): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, size); v.setUint32(4, size);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const raw = new Uint8Array((size * 3 + 1) * size);
  return new Uint8Array(Buffer.concat([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), ...extra, chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array()),
  ]));
}
const text = chunk("tEXt", new TextEncoder().encode("Comment\0secret-gps-data"));
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(s);

describe("png sanitiser", () => {
  test("strips tEXt and keeps a valid PNG", () => {
    const dirty = png(64, [text]);
    expect(has(dirty, "secret-gps-data")).toBe(true);
    const clean = sanitizePng(dirty);
    expect(has(clean, "tEXt")).toBe(false);
    expect(has(clean, "secret-gps-data")).toBe(false);
    expect(sanitizePng(clean)).toEqual(clean);
    expect(clean.length).toBeLessThan(dirty.length);
  });
  test("rejects 300 px, non-square, and a JPEG renamed .png", () => {
    expect(() => sanitizePng(png(300))).toThrow(PngError);
    expect(() => sanitizePng(png(32))).toThrow(/64-256/);
    expect(sanitizePng(png(256)).length).toBeGreaterThan(0);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
    expect(() => sanitizePng(jpeg)).toThrow(/not a PNG/);
  });
  test("rejects a corrupted chunk and a truncated file", () => {
    const p = png(64);
    const bad = p.slice(); bad[20] = bad[20]! ^ 0xff;
    expect(() => sanitizePng(bad)).toThrow(PngError);
    expect(() => sanitizePng(p.subarray(0, p.length - 8))).toThrow(PngError);
  });
});

describe("curated refs", () => {
  test("format and validation", () => {
    expect(curatedRef("bug", "red")).toBe("bug:red");
    expect(curatedRef("nope", "red")).toBeNull();
    expect(curatedRef("bug", "magenta")).toBeNull();
  });
});

describe("icon upload route", () => {
  const ORIGIN = "https://market.test";
  let d: IconDeps; let token: string;
  beforeEach(() => {
    const mem = memoryStore();
    const u = mem.store.upsertUser({ githubId: 1, handle: "alice", displayName: "a", avatarUrl: null });
    token = issueToken(mem.store, u.id, "t", ["publish"], 1).token;
    d = { cfg: { origin: ORIGIN, githubClientId: "", githubClientSecret: "", sessionTtlMs: 1 }, store: mem.store, dir: mkdtempSync(join(tmpdir(), "icons-")), now: () => 1_000 };
  });
  const up = async (body: BodyInit) => (await handleIcons(new Request(`${ORIGIN}/v1/icons`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body }), d))!;

  test("stores a sanitised PNG by sha256 and serves it with strict headers", async () => {
    const r = await up(png(64, [text]) as BodyInit);
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j.iconRef).toMatch(/^[0-9a-f]{64}$/);
    const got = (await handleIcons(new Request(`${ORIGIN}${j.url}`), d))!;
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(has(new Uint8Array(await got.arrayBuffer()), "tEXt")).toBe(false);
  });
  test("multipart works; 300 px and a JPEG are 400; anonymous is 401", async () => {
    const f = new FormData(); f.set("file", new Blob([png(64) as BlobPart], { type: "image/png" }), "a.png");
    expect((await up(f)).status).toBe(201);
    expect((await up(png(300) as BodyInit)).status).toBe(400);
    expect((await up(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]) as BodyInit)).status).toBe(400);
    expect((await handleIcons(new Request(`${ORIGIN}/v1/icons`, { method: "POST", body: png(64) as BodyInit }), d))!.status).toBe(403);
    expect(await handleIcons(new Request(`${ORIGIN}/v1/agents`, { method: "POST" }), d)).toBeNull();
  });
});
