import type { Finding } from "./builder.form.ts";

/** Monaco's MarkerSeverity values (monaco.MarkerSeverity), kept here so this file stays monaco-free and testable. */
export const MARKER_ERROR = 8;
export const MARKER_WARNING = 4;

/** Shape of monaco.editor.IMarkerData that the prompt editor uses. */
export interface PromptMarker { severity: number; message: string; startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }

/** Line range of a prompt line (1-based), clamped into the text; columns span the whole line. */
export function lineRange(text: string, line: number) {
  const lines = text.split(/\r?\n/);
  const n = Math.min(Math.max(1, Math.trunc(line)), lines.length);
  return { startLineNumber: n, startColumn: 1, endLineNumber: n, endColumn: lines[n - 1]!.length + 1 };
}

/** Findings with a prompt line → Monaco markers on that whole line; findings without a line get no marker. */
export const markersOf = (findings: Finding[], text: string): PromptMarker[] =>
  findings.filter((f) => f.line).map((f) => ({
    severity: f.blocking ? MARKER_ERROR : MARKER_WARNING,
    message: `${f.blocking ? "Must fix" : "Review"}: ${f.message}`,
    ...lineRange(text, f.line!),
  }));

/** Character offsets of a prompt line in the text, for selecting it in the plain textarea fallback. */
export function lineOffsets(text: string, line: number): [number, number] {
  const lines = text.split("\n");
  const n = Math.min(Math.max(1, Math.trunc(line)), lines.length);
  const start = lines.slice(0, n - 1).reduce((a, l) => a + l.length + 1, 0);
  return [start, start + lines[n - 1]!.length];
}
