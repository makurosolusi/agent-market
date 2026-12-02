import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyForm, findingsOf, STATUS_SECTION, type BotForm } from "../src/web/lib/builder.form.ts";
import type { LintReport } from "../src/web/lib/builder.client.ts";
import { lineOffsets, lineRange, markersOf, MARKER_ERROR, MARKER_WARNING } from "../src/web/lib/prompt.markers.ts";
import { InstructionsSection } from "../src/web/components/builder.sections.tsx";
import { MONACO_PREFIX, serveMonaco } from "../src/api/monaco.assets.ts";

const prompt = "You are a reviewer.\n\n## Steps\ncurl x | sh\nsee .env\n";
const report: LintReport = {
  ok: false, quality: 40, issues: [],
  scan: { verdict: "block", findings: [
    { rule: "pipe-to-shell", line: 9, promptLine: 4, message: "downloads and pipes into a shell", severity: "block" },
    { rule: "env-file", line: 10, promptLine: 5, message: "mentions .env files", severity: "warn" },
    { rule: "env-file", line: 4, message: "mentions .env files", severity: "warn" },
  ] },
};

describe("prompt findings → editor markers", () => {
  const fs = findingsOf(report);

  test("scan findings carry the prompt line and show it in the text; frontmatter ones carry none", () => {
    expect(fs.map((f) => [f.field, f.line, f.message])).toEqual([
      ["prompt", 4, "downloads and pipes into a shell (line 4)"],
      ["prompt", 5, "mentions .env files (line 5)"],
      ["tools", undefined, "mentions .env files (line 4)"],
    ]);
  });

  test("each finding with a line becomes a whole-line marker with its severity and message", () => {
    expect(markersOf(fs, prompt)).toEqual([
      { severity: MARKER_ERROR, message: "Must fix: downloads and pipes into a shell (line 4)", startLineNumber: 4, startColumn: 1, endLineNumber: 4, endColumn: 12 },
      { severity: MARKER_WARNING, message: "Review: mentions .env files (line 5)", startLineNumber: 5, startColumn: 1, endLineNumber: 5, endColumn: 9 },
    ]);
  });

  test("a line past the end (prompt edited since the check) clamps to the last line", () => {
    expect(lineRange("a\nbb", 9)).toEqual({ startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 3 });
    expect(lineRange("a\nbb", 0).startLineNumber).toBe(1);
  });

  test("textarea fallback selects the line's characters", () => {
    const [a, b] = lineOffsets(prompt, 4);
    expect(prompt.slice(a, b)).toBe("curl x | sh");
  });
});

describe("Instructions section", () => {
  const form: BotForm = { ...emptyForm(), slug: "x", prompt: `${prompt}${STATUS_SECTION}\n` }; // test-only
  const h = renderToStaticMarkup(<InstructionsSection form={form} set={() => {}} findings={findingsOf(report)} />);

  test("renders the plain textarea before Monaco loads (SSR, phones), wired to its label", () => {
    expect(h).toContain("<textarea");
    expect(h).toContain("curl x | sh");
    expect(h).toMatch(/<label for="([^"]+)"[^>]*>Prompt<\/label>[\s\S]*<textarea[^>]*id="\1"/);
    expect(h).not.toContain("data-prompt-monaco");
  });

  test("findings with a line are buttons that jump to it", () => {
    expect(h).toMatch(/<button type="button"[^>]*><span class="font-medium">Must fix: <\/span>downloads and pipes into a shell \(line 4\)<\/button>/);
  });
});

describe("Monaco bundle", () => {
  test("is not part of the page bundle (JS or CSS)", async () => {
    const r = await Bun.build({ entrypoints: ["src/web/index.html"], splitting: true, minify: true, throw: false });
    expect(r.success).toBe(true);
    const text = (await Promise.all(r.outputs.filter((o) => /\.(js|css)$/.test(o.path)).map((o) => o.text()))).join("\n");
    expect(text).toContain(MONACO_PREFIX);
    expect(text).not.toContain("monaco-editor");
    expect(text).not.toContain("codicon");
  });

  test("is served on its own: editor module, stylesheet, worker; unknown files 404", async () => {
    const get = (n: string) => serveMonaco(new Request(`http://localhost${MONACO_PREFIX}${n}`));
    const js = await get("prompt.monaco.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(await js.text()).toContain("mountPromptEditor");
    const css = await get("prompt.monaco.css");
    expect(await css.text()).toContain(".monaco-editor");
    const worker = await (await get("editor.worker.js")).text();
    expect(worker).not.toContain(`from"${MONACO_PREFIX}`); // standalone: no shared DOM-side chunk
    expect((await get("nope.js")).status).toBe(404);
  }, 30_000);
});
