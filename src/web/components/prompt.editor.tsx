import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Finding } from "@/lib/builder.form.ts";
import { lineOffsets, markersOf } from "@/lib/prompt.markers.ts";
import type { PromptEditorHandle } from "@/components/prompt.monaco.ts";
import { inputCls } from "@/components/builder.fields.tsx";

/** Monaco above this width; phones get the plain textarea (Monaco is not touch-friendly). */
export const MONACO_MEDIA = "(min-width: 641px)";
/** The Monaco bundle served by src/api/monaco.assets.ts (its MONACO_PREFIX); kept out of the page bundle on purpose. */
const MONACO_JS = "/assets/monaco/prompt.monaco.js";
const MONACO_CSS = "/assets/monaco/prompt.monaco.css";

/** Loads the Monaco module and its stylesheet once. */
function loadMonaco(): Promise<typeof import("@/components/prompt.monaco.ts")> {
  if (!document.querySelector(`link[href="${MONACO_CSS}"]`)) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: MONACO_CSS }));
  // A runtime URL, not a literal path, so Bun's page bundler leaves Monaco out of the page bundle.
  const url = MONACO_JS;
  return import(url);
}

export interface PromptEditorRef { reveal(line: number): void }
interface Props {
  value: string; onChange: (v: string) => void; findings: Finding[]; ref?: Ref<PromptEditorRef>;
  id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean;
}

/**
 * The bot prompt editor: Monaco (Markdown, line numbers, lint markers) on wide screens, loaded on demand; a plain
 * textarea on phones, before Monaco loads and in SSR. `ref.reveal(line)` scrolls to and selects a prompt line.
 */
export function PromptEditor({ value, onChange, findings, ref, id, ...aria }: Props) {
  const [wide, setWide] = useState(false);
  const [ready, setReady] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const ed = useRef<PromptEditorHandle | null>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  useEffect(() => {
    const mq = matchMedia(MONACO_MEDIA);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (!wide) return;
    let gone = false;
    loadMonaco().then(({ mountPromptEditor }) => {
      if (gone || !host.current) return;
      ed.current = mountPromptEditor(host.current, { value: latest.current.value, ariaLabel: "Prompt (Markdown)", onChange: (v) => latest.current.onChange(v) });
      setReady(true);
    }, (e) => console.warn(`prompt editor: Monaco failed to load, keeping the plain textarea (${(e as Error).message})`));
    return () => { gone = true; ed.current?.dispose(); ed.current = null; setReady(false); };
  }, [wide]);

  useEffect(() => { ed.current?.setValue(value); }, [value, ready]);
  useEffect(() => { ed.current?.setMarkers(markersOf(findings, value)); }, [findings, value, ready]);

  useImperativeHandle(ref, () => ({
    reveal(line) {
      if (ed.current) return ed.current.reveal(line);
      const t = area.current;
      if (!t) return;
      const [a, b] = lineOffsets(t.value, line);
      t.focus();
      t.setSelectionRange(a, b);
      // Scroll the line into view: setSelectionRange does not scroll in every browser.
      t.scrollTop = (t.value.slice(0, a).split("\n").length - 1) * parseFloat(getComputedStyle(t).lineHeight || "20") - t.clientHeight / 3;
    },
  }), []);

  return (
    <div>
      <textarea
        ref={area} id={ready ? undefined : id} {...aria} hidden={ready} rows={18} value={value} onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} py-2 font-mono leading-relaxed`} spellCheck={false}
      />
      {wide && <div ref={host} id={ready ? id : undefined} data-prompt-monaco hidden={!ready} className="mt-1 overflow-hidden rounded-md border border-input" />}
      {ready && <p className="mt-1 text-xs text-muted-foreground">Tab indents; press Ctrl+M (Ctrl+Shift+M on Mac) to make Tab move focus instead.</p>}
    </div>
  );
}
