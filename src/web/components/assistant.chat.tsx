import { useEffect, useRef, useState, type ReactNode } from "react";
import { assistantErrorView } from "@/lib/assistant.error.ts";
import type { ChatItem, ChatState } from "@/lib/assistant.state.ts";
import { EXAMPLES } from "@/lib/builder.form.ts";
import { Icons } from "@/lib/icons.ts";
import { AskRow, AssistantRow, ContextDivider, DraftRow, ErrorRow, NoticeRow, ToolRow, UserRow } from "@/components/assistant.rows.tsx";
import { ghostBtn } from "@/components/builder.start.tsx";

/** How long a reply may go silent before "Still working…". */
export const STILL_WORKING_MS = 15_000;
const NEAR_BOTTOM_PX = 80;

/** One sentence for screen readers when a reply finishes (the log itself stays quiet while text streams). */
export function announcementOf(s: ChatState): string {
  if (s.busy || !s.items.length) return "";
  const at = s.items.findLastIndex((i) => i.kind === "user");
  if (s.items.slice(at).some((i) => i.kind === "draft" && i.undone)) return ""; // after Undo the earlier "Bot updated" must not stay in the live region
  const parts = s.items.slice(at + 1).flatMap((i): string[] =>
    i.kind === "assistant" ? [i.text.slice(0, 200)] : i.kind === "draft" ? [`Bot updated. ${i.summary}`] : i.kind === "ask" ? [i.question]
    : i.kind === "proposal" ? [`Proposed change. ${i.summary}`] : i.kind === "notice" ? [i.text] : i.kind === "error" ? [assistantErrorView(i.code, i.message, i.retry, false).title] : []);
  return parts.length ? `Assistant: ${parts.join(" ")}` : "";
}

/** The assistant is closed for now (not set up, daily cap, paused): the composer says why. */
export function blockedReason(s: ChatState, admin: boolean): string | null {
  const last = s.items.at(-1);
  if (last?.kind !== "error") return null;
  const v = assistantErrorView(last.code, last.message, last.retry, admin);
  return v.retry || v.signIn ? null : v.title;
}

/** First visit: what the assistant does and example goals to start from. */
/** Suggestions for an empty edit chat: `prefill` ones need the author to finish the sentence, so they fill the message box instead of sending. */
export const EDIT_SUGGESTIONS = [
  { label: "Make answers shorter" }, { label: "Make it stricter" }, { label: "Add a rule…", prefill: "Add a rule: " }, { label: "Change its tone to friendly" },
] as const;

function Welcome({ edit, signedIn, offline, onPick, onPrefill }: { edit: boolean; signedIn: boolean; offline: boolean; onPick: (t: string) => void; onPrefill: (t: string) => void }) {
  const disabled = !signedIn || offline;
  return (
    <div className="mx-auto my-auto max-w-md space-y-4 py-4 text-center">
      <span aria-hidden className="mx-auto inline-flex size-12 items-center justify-center rounded-full bg-muted"><Icons.assist className="size-6 text-brand" /></span>
      <h2 className="text-xl font-semibold">{edit ? "What should change?" : "What should your bot do?"}</h2>
      <p className="text-sm text-muted-foreground">{edit
        ? "Tell me what to change. I propose the edit and show what differs; nothing is saved until you accept it."
        : "Tell me the job in a sentence. I ask at most two questions, fill in the bot on the right, and you review it before anything is published."}</p>
      <ul aria-label={edit ? "Suggested changes" : "Example goals"} className="flex flex-wrap justify-center gap-2">
        {(edit ? EDIT_SUGGESTIONS : EXAMPLES.map((label) => ({ label }))).map((x) => (
          <li key={x.label}><button type="button" disabled={disabled} onClick={() => ("prefill" in x ? onPrefill(x.prefill) : onPick(x.label))} className="min-h-11 rounded-full border px-4 text-sm hover:bg-surface-hover disabled:opacity-50">{x.label}</button></li>
        ))}
      </ul>
      {!signedIn ? <p className="text-sm text-muted-foreground">Sign in to start the conversation.</p>
        : offline && <p className="text-sm text-muted-foreground">You are offline. Reconnect to start.</p>}
    </div>
  );
}

/** The conversation: a log with streaming text, tool rows, drafts, questions, proposals and errors; follows the newest text unless you scroll up. */
export function AssistantChat({ state, signedIn, admin, offline, canRegenerate, onSend, onPrefill, onRetry, onNewChat, onRegenerate, onUndo, renderProposal }: {
  state: ChatState; signedIn: boolean; admin: boolean; offline: boolean; canRegenerate: boolean;
  onSend: (t: string) => void; onPrefill?: (t: string) => void; onRetry: () => void; onNewChat?: () => void; onRegenerate: () => void; onUndo: () => void; renderProposal: (item: Extract<ChatItem, { kind: "proposal" }>) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [slow, setSlow] = useState(false);
  const last = state.items.at(-1);
  const sig = `${state.items.length}:${last?.kind === "assistant" ? last.text.length : 0}`;
  const reduce = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const toEnd = () => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: reduce() ? "auto" : "smooth" });

  useEffect(() => { if (pinned) box.current?.scrollTo({ top: box.current.scrollHeight }); }, [sig, pinned]);
  useEffect(() => {
    setSlow(false);
    if (!state.busy) return;
    const t = setTimeout(() => setSlow(true), STILL_WORKING_MS);
    return () => clearTimeout(t);
  }, [state.busy, sig]);

  const lastUndoable = state.undo.at(-1)?.itemId;
  const lastAsk = state.items.findLast((i) => i.kind === "ask");
  const waiting = state.busy && (last?.kind === "user" || last?.kind === "tool" || (last?.kind === "assistant" && !last.text));
  const divider = state.contextFrom;

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={box} onScroll={(e) => { const el = e.currentTarget; setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX); }} className="flex h-full flex-col overflow-y-auto overscroll-contain px-3 py-4 sm:px-4">
        {state.items.length === 0 && <Welcome edit={state.mode === "edit"} signedIn={signedIn} offline={offline} onPick={onSend} onPrefill={onPrefill ?? onSend} />}
        <ol role="log" aria-label="Conversation with the assistant" aria-live="off" aria-busy={state.busy} className="space-y-4">
          {state.items.map((it) => (
            <ItemRow key={it.id} item={it} divider={divider === it.id} running={state.busy && it === last} undoable={it.id === lastUndoable && !state.busy} activeAsk={!state.busy && it === lastAsk && !it.answered}
              admin={admin} onSend={onSend} onRetry={onRetry} onNewChat={onNewChat} onUndo={onUndo} renderProposal={renderProposal} />
          ))}
          {waiting && (
            <li className="ml-10 flex items-center gap-2 text-sm text-muted-foreground">
              <span aria-hidden className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} style={{ animationDelay: `${i * 150}ms` }} className="size-1.5 rounded-full bg-current motion-safe:animate-bounce" />)}</span>
              {slow ? "Still working… this can take a moment." : "Thinking…"}
            </li>
          )}
          {state.busy && !waiting && slow && <li className="ml-10 text-sm text-muted-foreground">Still working…</li>}
          {canRegenerate && last?.kind !== "error" && <li className="ml-10"><button type="button" onClick={onRegenerate} className={ghostBtn}><Icons.retry aria-hidden className="size-4" />Regenerate</button></li>}
        </ol>
        {state.turnsLeft !== null && state.turnsLeft <= 5 && <p className="mt-4 text-center text-xs text-muted-foreground">{state.turnsLeft === 0 ? "That was your last assistant message for today." : `${state.turnsLeft} assistant message${state.turnsLeft === 1 ? "" : "s"} left today.`}</p>}
      </div>
      {!pinned && state.items.length > 0 && (
        <button type="button" onClick={() => { setPinned(true); toEnd(); }} className="absolute bottom-3 left-1/2 inline-flex min-h-11 -translate-x-1/2 items-center gap-1.5 rounded-full border bg-card px-4 text-sm shadow-md hover:bg-surface-hover">
          <Icons.down aria-hidden className="size-4" />Jump to latest
        </button>
      )}
      <div role="status" aria-live="polite" className="sr-only">{announcementOf(state)}</div>
    </div>
  );
}

function ItemRow({ item, divider, running, undoable, activeAsk, admin, onSend, onRetry, onNewChat, onUndo, renderProposal }: {
  item: ChatItem; divider: boolean; running: boolean; undoable: boolean; activeAsk: boolean; admin: boolean;
  onSend: (t: string) => void; onRetry: () => void; onNewChat?: () => void; onUndo: () => void; renderProposal: (i: Extract<ChatItem, { kind: "proposal" }>) => ReactNode;
}) {
  const row = (() => {
    switch (item.kind) {
      case "user": return <UserRow item={item} />;
      case "assistant": return <AssistantRow item={item} />;
      case "tool": return <ToolRow item={item} running={running} />;
      case "draft": return <DraftRow item={item} canUndo={undoable} onUndo={onUndo} />;
      case "ask": return <AskRow item={item} active={activeAsk} onPick={onSend} />;
      case "notice": return <NoticeRow item={item} />;
      case "error": return <ErrorRow item={item} admin={admin} onRetry={onRetry} onNewChat={onNewChat} />;
      case "proposal": return <li className="ml-10">{renderProposal(item)}</li>;
    }
  })();
  return <>{divider && <ContextDivider />}{row}</>;
}
