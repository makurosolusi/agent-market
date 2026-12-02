import tailwind from "bun-plugin-tailwind";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { buildMonaco, MONACO_EMBED_DIR } from "../src/api/monaco.assets.ts";

export const TARGETS = ["bun-darwin-arm64", "bun-darwin-x64", "bun-linux-x64", "bun-linux-arm64", "bun-windows-x64"] as const;
type Target = (typeof TARGETS)[number];
const NAME = "agent-market";
const DIST = "dist";
// The prebuilt Monaco bundle; its folder name is the path the binary finds it under (compile.assets keeps the basename).
export const MONACO_OUT = join(DIST, ".build", MONACO_EMBED_DIR);

/** Writes the Monaco bundle to `dir` so the binary can embed it (the binary has no node_modules to build it from). */
export async function writeMonaco(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [name, blob] of await buildMonaco()) await Bun.write(join(dir, name), blob);
}

/** Compiles the server, its web UI (HTML import, Tailwind) and the prebuilt Monaco bundle into one executable. */
export async function buildBinary(outfile: string, target?: Target): Promise<void> {
  const result = await Bun.build({
    entrypoints: ["src/server.ts"],
    // The JS API (not the CLI) is needed so bun-plugin-tailwind runs on the web UI's HTML import.
    plugins: [tailwind],
    minify: true,
    // Bundles React's production build into the web UI instead of the dev build.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    compile: {
      outfile,
      ...(target ? { target } : {}),
      assets: [MONACO_OUT],
      // Like `bun run start`, a .env in the working directory is loaded. Never bunfig.toml (it can preload code),
      // tsconfig or package.json: the binary ships its own build of those.
      autoloadDotenv: true,
      autoloadBunfig: false,
      autoloadTsconfig: false,
      autoloadPackageJson: false,
    },
  });
  if (!result.success) throw new AggregateError(result.logs, `build failed for ${outfile} (${target ?? "host"})`);
}

/** Output path: `dist/agent-market` for the host, `dist/agent-market-<os>-<arch>[.exe]` for a target. */
export function outfileFor(target?: Target): string {
  const suffix = target ? `-${target.replace(/^bun-/, "")}` : "";
  return join(DIST, `${NAME}${suffix}${target?.includes("windows") ? ".exe" : ""}`);
}

/** `bun scripts/build.ts [target|all]`: the host binary, one target, or every target plus dist/SHA256SUMS. */
if (import.meta.main) {
  const arg = Bun.argv[2];
  if (arg && arg !== "all" && !TARGETS.includes(arg as Target)) {
    throw new Error(`unknown target "${arg}"; expected one of: all, ${TARGETS.join(", ")}`);
  }
  const targets: (Target | undefined)[] = arg === "all" ? [...TARGETS] : [arg as Target | undefined];
  await writeMonaco(MONACO_OUT);
  const sums: string[] = [];
  for (const target of targets) {
    const outfile = outfileFor(target);
    await buildBinary(outfile, target);
    const bytes = await Bun.file(outfile).bytes();
    sums.push(`${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}  ${outfile.slice(DIST.length + 1)}`);
    console.log(`built ${outfile} (${(bytes.length / 1048576).toFixed(1)} MB)`);
  }
  if (arg === "all") await Bun.write(join(DIST, "SHA256SUMS"), `${sums.join("\n")}\n`);
}
