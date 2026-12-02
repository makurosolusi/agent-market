import { fileURLToPath } from "node:url";

/** URL prefix of the Monaco bundle; the web prompt editor (src/web/components/prompt.editor.tsx) loads from here. */
export const MONACO_PREFIX = "/assets/monaco/";

// Monaco is built as its own bundle, not through the index.html import: Bun hoists CSS of lazy chunks into the
// entry stylesheet, which would add Monaco's ~157 KB of CSS to every page. Built once per process, on first request.
// The worker is a build of its own: sharing chunks with the editor would make it load the 3 MB DOM-side bundle.
const EDITOR = fileURLToPath(import.meta.resolve("../web/components/prompt.monaco.ts"));
const WORKER = fileURLToPath(import.meta.resolve("monaco-editor/editor/editor.worker.js"));
let built: Promise<Map<string, Blob>> | null = null;

async function bundle(entry: string, splitting: boolean) {
  const r = await Bun.build({
    entrypoints: [entry], target: "browser", format: "esm", splitting, minify: true, publicPath: MONACO_PREFIX,
    naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
  });
  if (!r.success) throw new Error(`monaco bundle: build of ${entry} failed (${r.logs.map((l) => l.message).join("; ")})`);
  return r.outputs.map((o) => [o.path.replace(/^\.\//, ""), o] as const);
}
const build = async () => new Map([...(await bundle(EDITOR, true)), ...(await bundle(WORKER, false))]);

/** Serves the Monaco editor bundle (editor module, its CSS and font, the editor worker) under MONACO_PREFIX. */
export async function serveMonaco(req: Request): Promise<Response> {
  const name = new URL(req.url).pathname.slice(MONACO_PREFIX.length);
  built ??= build().catch((e) => { built = null; throw e; });
  const file = (await built).get(name);
  if (!file) return new Response("Not found", { status: 404 });
  // Entry names are fixed (no hash), so revalidate; hashed chunks and assets never change for a given build.
  return new Response(file, { headers: { "Content-Type": file.type, "Cache-Control": /-[a-z0-9]{8}\./.test(name) ? "public, max-age=31536000, immutable" : "no-cache" } });
}
