/** SVG to PNG with resvg compiled to WebAssembly (no native binary, so the single-file builds for every OS keep working). */
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import wasmFile from "@resvg/resvg-wasm/index_bg.wasm" with { type: "file" };
import regularFile from "./fonts/Inter_400Regular.ttf" with { type: "file" };
import boldFile from "./fonts/Inter_700Bold.ttf" with { type: "file" };

/** Family name inside the bundled Inter files; every `<text>` must use it (system fonts are not loaded). */
export const FONT_FAMILY = "Inter";

let ready: Promise<Uint8Array[]> | null = null;
/** Loads the wasm module and the fonts once, on the first render. */
function init(): Promise<Uint8Array[]> {
  ready ??= (async () => {
    await initWasm(Bun.file(wasmFile).arrayBuffer());
    return Promise.all([regularFile, boldFile].map(async (f) => new Uint8Array(await Bun.file(f).arrayBuffer())));
  })();
  return ready;
}

/** Rasterises `svg` at `width` pixels wide. */
export async function svgToPng(svg: string, width: number): Promise<Uint8Array> {
  const fontBuffers = await init();
  const r = new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { fontBuffers, loadSystemFonts: false, defaultFontFamily: FONT_FAMILY } });
  try {
    return r.render().asPng();
  } finally {
    r.free();
  }
}
