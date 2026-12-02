// Built and served on its own by src/api/monaco.assets.ts and loaded on demand by prompt.editor.tsx, so Monaco
// (JS and CSS) only ships to the Build pages on wide screens.
// Slim Monaco: the core API, the Markdown tokenizer and the few editor features the prompt editor uses,
// instead of monaco-editor's main entry (every language and its workers).
import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/features/codicon/register.js";
import "monaco-editor/editor/browser/coreCommands.js";
import "monaco-editor/editor/contrib/hover/browser/hoverContribution.js";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard.js";
import "monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js";
import "monaco-editor/editor/contrib/folding/browser/folding.js";
import "monaco-editor/editor/contrib/gotoError/browser/gotoError.js";
import "monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js";
import "monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js";
import "monaco-editor/editor/contrib/toggleTabFocusMode/browser/toggleTabFocusMode.js";
import "monaco-editor/editor/contrib/find/browser/findController.js";
import "monaco-editor/editor/common/standaloneStrings.js";
import "monaco-editor/languages/definitions/markdown/register.js";
import "./prompt.monaco.css";
import type { PromptMarker } from "@/lib/prompt.markers.ts";

/** Built next to this module by src/api/monaco.assets.ts; Markdown needs no language worker, only the editor worker. */
const EDITOR_WORKER_URL = "/assets/monaco/editor.worker.js"; // MONACO_PREFIX + entry name
const OWNER = "prompt-lint";
const MIN_LINES = 20;
const MAX_VIEWPORT_SHARE = 0.7;

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker: () => new Worker(EDITOR_WORKER_URL, { type: "module", name: "monaco-editor-worker" }),
};

/** Site theme as shown: <html data-theme>, else the OS preference (same rule as index.css). */
const siteDark = () => (document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";

export interface PromptEditorHandle { setValue(v: string): void; setMarkers(m: PromptMarker[]): void; reveal(line: number): void; dispose(): void }

/** Mounts a Markdown Monaco editor in `el` that follows the site theme and grows from 20 lines to 70% of the viewport. */
export function mountPromptEditor(el: HTMLElement, opts: { value: string; ariaLabel: string; onChange: (v: string) => void }): PromptEditorHandle {
  const editor = monaco.editor.create(el, {
    value: opts.value, language: "markdown", ariaLabel: opts.ariaLabel, theme: siteDark() ? "vs-dark" : "vs",
    lineNumbers: "on", wordWrap: "on", minimap: { enabled: false }, glyphMargin: true, fontSize: 14, scrollBeyondLastLine: false,
    automaticLayout: true, renderLineHighlight: "line", fixedOverflowWidgets: true, tabSize: 2,
  });
  const model = editor.getModel()!;
  const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight);
  const fit = () => {
    const max = Math.max(MIN_LINES * lineHeight, window.innerHeight * MAX_VIEWPORT_SHARE);
    el.style.height = `${Math.min(Math.max(editor.getContentHeight(), MIN_LINES * lineHeight), max)}px`;
  };
  fit();
  const glyphs = editor.createDecorationsCollection();
  const subs = [
    // Next frame: resizing inside the layout pass trips "ResizeObserver loop" errors with automaticLayout.
    editor.onDidContentSizeChange(() => requestAnimationFrame(fit)),
    editor.onDidChangeModelContent(() => opts.onChange(editor.getValue())),
  ];
  const retheme = () => monaco.editor.setTheme(siteDark() ? "vs-dark" : "vs");
  const themeObs = new MutationObserver(retheme);
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const os = matchMedia("(prefers-color-scheme: dark)");
  os.addEventListener("change", retheme);

  return {
    setValue(v) {
      // Push an edit instead of setValue so outside changes (e.g. "Add report section") stay undoable.
      if (v !== editor.getValue()) editor.executeEdits("prompt-sync", [{ range: model.getFullModelRange(), text: v }]);
    },
    setMarkers(markers) {
      monaco.editor.setModelMarkers(model, OWNER, markers);
      // One gutter icon per line: the worst severity, every message in its hover.
      const byLine = new Map<number, { error: boolean; messages: string[] }>();
      for (const m of markers) {
        const g = byLine.get(m.startLineNumber) ?? { error: false, messages: [] };
        g.error ||= m.severity === monaco.MarkerSeverity.Error;
        g.messages.push(m.message);
        byLine.set(m.startLineNumber, g);
      }
      glyphs.set([...byLine].map(([line, g]) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: {
          glyphMarginClassName: g.error ? "codicon codicon-error pm-glyph-error" : "codicon codicon-warning pm-glyph-warn",
          glyphMarginHoverMessage: g.messages.map((value) => ({ value })),
        },
      })));
    },
    reveal(line) {
      const n = Math.min(Math.max(1, line), model.getLineCount());
      editor.revealLineInCenter(n);
      editor.setSelection(new monaco.Selection(n, 1, n, model.getLineMaxColumn(n)));
      editor.focus();
    },
    dispose() {
      themeObs.disconnect();
      os.removeEventListener("change", retheme);
      for (const s of subs) s.dispose();
      editor.dispose();
    },
  };
}
