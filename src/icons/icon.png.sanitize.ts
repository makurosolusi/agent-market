/** PNG upload sanitiser (plan 8): no image library, keeps only the chunks needed to render and recomputes every CRC. */
export const ICON_MAX_BYTES = 100 * 1024;
export const ICON_MIN_PX = 64;
export const ICON_MAX_PX = 256;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const KEEP = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);

export class PngError extends Error {}

const u32 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset).getUint32(o);

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)) >>> 0);
  return out;
}

/** Returns a clean copy of a square 64-256 px PNG; throws PngError for anything else (JPEG, truncated, corrupt, oversize). */
export function sanitizePng(input: Uint8Array): Uint8Array {
  if (input.length > ICON_MAX_BYTES) throw new PngError(`icon is over ${ICON_MAX_BYTES} bytes`);
  if (input.length < 8 || SIGNATURE.some((s, i) => input[i] !== s)) throw new PngError("not a PNG file (bad signature)");
  const kept: Uint8Array[] = [];
  let pos = 8;
  let first = true, idat = 0, ended = false;
  while (pos + 12 <= input.length && !ended) {
    const len = u32(input, pos);
    const end = pos + 12 + len;
    if (end > input.length) throw new PngError("truncated PNG chunk");
    const type = String.fromCharCode(...input.subarray(pos + 4, pos + 8));
    const data = input.subarray(pos + 8, pos + 8 + len);
    if (Bun.hash.crc32(input.subarray(pos + 4, pos + 8 + len)) >>> 0 !== u32(input, pos + 8 + len)) throw new PngError(`bad CRC in ${type} chunk`);
    if (first !== (type === "IHDR")) throw new PngError("IHDR must be the first chunk");
    if (type === "IHDR") {
      if (len !== 13) throw new PngError("bad IHDR length");
      const w = u32(data, 0), h = u32(data, 4);
      if (w !== h) throw new PngError(`icon must be square (got ${w}x${h})`);
      if (w < ICON_MIN_PX || w > ICON_MAX_PX) throw new PngError(`icon must be ${ICON_MIN_PX}-${ICON_MAX_PX} px (got ${w})`);
    }
    first = false;
    if (type === "IDAT") idat++;
    if (type === "IEND") ended = true;
    if (KEEP.has(type)) kept.push(chunk(type, data));
    pos = end;
  }
  if (!ended || idat === 0) throw new PngError("PNG has no image data or no IEND chunk");
  return new Uint8Array(Buffer.concat([Uint8Array.from(SIGNATURE), ...kept]));
}
