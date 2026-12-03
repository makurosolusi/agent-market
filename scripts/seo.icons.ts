/** `bun scripts/seo.icons.ts`: regenerates the site icons in src/seo/static from the manager bot face (committed output; rerun after changing the face). */
import { join } from "node:path";
import { faceSvg } from "../src/seo/seo.face.ts";
import { svgToPng } from "../src/seo/seo.png.ts";

const OUT = join(import.meta.dir, "..", "src", "seo", "static");
const BG = "#0b1220";
const FACE = (size: number) => faceSvg("manager", "violet", size);

/** The face centred on a solid square; `fill` is the share of the canvas the 64-unit face box takes (maskable icons keep to the inner 80%). */
const tile = (size: number, fill: number): string => {
  const k = (size * fill) / 64;
  const off = (size - 64 * k) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${BG}"/><g transform="translate(${off} ${off}) scale(${k})">${FACE(64)}</g></svg>`;
};

/** ICO container whose images are PNGs (supported since Vista; every browser reads them). */
function ico(images: { size: number; png: Uint8Array }[]): Uint8Array {
  const head = new Uint8Array(6 + 16 * images.length);
  const v = new DataView(head.buffer);
  v.setUint16(2, 1, true);
  v.setUint16(4, images.length, true);
  let offset = head.length;
  images.forEach((im, i) => {
    const e = 6 + 16 * i;
    head[e] = im.size; head[e + 1] = im.size;
    v.setUint16(e + 4, 1, true); v.setUint16(e + 6, 32, true);
    v.setUint32(e + 8, im.png.length, true); v.setUint32(e + 12, offset, true);
    offset += im.png.length;
  });
  return new Uint8Array(Buffer.concat([head, ...images.map((i) => i.png)]));
}

const write = (name: string, data: string | Uint8Array) => Bun.write(join(OUT, name), data);
const face = (w: number) => svgToPng(FACE(64), w);
const ICO_SIZES = [16, 32, 48];

await write("favicon.svg", FACE(64));
await write("favicon-16x16.png", await face(16));
await write("favicon-32x32.png", await face(32));
await write("favicon.ico", ico(await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await face(size) })))));
await write("apple-touch-icon.png", await svgToPng(tile(180, 0.72), 180));
await write("icon-192.png", await svgToPng(tile(192, 0.72), 192));
await write("icon-512.png", await svgToPng(tile(512, 0.72), 512));
await write("icon-maskable-512.png", await svgToPng(tile(512, 0.5), 512));
console.log(`wrote site icons to ${OUT}`);
