import { useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Icons } from "@/lib/icons.ts";
import { loginHref } from "@/lib/path.route.ts";
import { primaryBtn, ghostBtn } from "@/components/builder.start.tsx";
import { cn } from "@/lib/cn.ts";

/** Longest message the server accepts. */
export const MESSAGE_MAX = 4000;
const COUNTER_FROM = MESSAGE_MAX - 400;
const MAX_ROWS_PX = 192;

export interface ComposerHandle { focus(text?: string): void }

/**
 * Message box: Enter sends, Shift+Enter adds a line, Esc stops a running reply. While a reply runs the send button becomes Stop.
 * `disabledReason` (offline, limit reached, not set up) turns the box off and says why in words.
 */
export function AssistantComposer({ busy, signedIn, disabledReason, locked, onSend, onStop, ref, placeholder = "Describe your bot" }: {
  busy: boolean; signedIn: boolean; disabledReason?: string | null; /** Off without a message of its own: the page already says why (offline banner, error row). */ locked?: boolean; onSend: (text: string) => void; onStop: () => void; ref?: Ref<ComposerHandle>; placeholder?: string;
}) {
  const [text, setText] = useState("");
  const el = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus(t) { if (t !== undefined) setText(t); el.current?.focus(); } }), []);
  if (!signedIn) {
    return (
      <div className="flex flex-wrap items-center gap-3 border-t bg-background p-3">
        <a href={loginHref("/build")} className={primaryBtn}><Icons.signIn aria-hidden className="size-4" />Sign in to chat</a>
        <span className="text-sm text-muted-foreground">The assistant needs an account. <a href="/build/advanced" className="underline">Build manually</a> works without one.</span>
      </div>
    );
  }
  const off = !!disabledReason || locked === true;
  const send = () => {
    const t = text.trim();
    if (!t || busy || off) return;
    onSend(t);
    setText("");
    if (el.current) el.current.style.height = "";
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
    else if (e.key === "Escape" && busy) { e.preventDefault(); onStop(); }
  };
  return (
    <form className="border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {disabledReason && <p id="composer-off" className="mb-2 text-sm text-muted-foreground">{disabledReason}</p>}
      <div className={cn("flex items-end gap-2 rounded-xl border bg-card p-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40", off && "opacity-60")}>
        <textarea ref={el} rows={1} value={text} disabled={off} maxLength={MESSAGE_MAX} aria-label="Message to the assistant" aria-describedby={disabledReason ? "composer-off" : undefined}
          placeholder={locked ? "Not available right now" : placeholder} enterKeyHint="send" onKeyDown={key}
          onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, MAX_ROWS_PX)}px`; }}
          className="block max-h-48 min-h-11 w-full resize-none bg-transparent px-2 py-2.5 text-base outline-none disabled:cursor-not-allowed sm:text-sm" />
        {busy
          ? <button type="button" onClick={onStop} className={cn(ghostBtn, "shrink-0")}><Icons.stop aria-hidden className="size-4" />Stop<span className="sr-only"> (Esc)</span></button>
          : <button type="submit" disabled={off || !text.trim()} className={cn(primaryBtn, "shrink-0")}><Icons.send aria-hidden className="size-4" />Send</button>}
      </div>
      <p className="mt-1 flex justify-between px-1 text-xs text-muted-foreground">
        <span className="max-sm:hidden">Enter to send · Shift+Enter for a new line{busy ? " · Esc to stop" : ""}</span>
        {text.length >= COUNTER_FROM && <span className={cn("ml-auto tabular-nums", text.length >= MESSAGE_MAX && "font-medium text-danger")}>{text.length}/{MESSAGE_MAX}</span>}
      </p>
    </form>
  );
}
