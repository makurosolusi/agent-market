import type { ReactNode } from "react";
import { assistantErrorView } from "@/lib/assistant.error.ts";
import { FIELD_LABEL } from "@/lib/assistant.fields.ts";
import type { ChatItem } from "@/lib/assistant.state.ts";
import { Icons } from "@/lib/icons.ts";
import { loginHref } from "@/lib/path.route.ts";
import { btn } from "@/components/builder.start.tsx";
import { cn } from "@/lib/cn.ts";
import { Markdown } from "@/lib/markdown.render.tsx";

type Of<K extends ChatItem["kind"]> = Extract<ChatItem, { kind: K }>;

export const UserRow = ({ item }: { item: Of<"user"> }) => (
  <li className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2 text-sm text-primary-foreground"><span className="sr-only">You: </span>{item.text}</p></li>
);

export const AssistantRow = ({ item }: { item: Of<"assistant"> }) => (
  <li className="flex gap-3">
    <span aria-hidden className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted"><Icons.assist className="size-4 text-brand" /></span>
    <div className="min-w-0 max-w-[85%] text-sm leading-relaxed"><span className="sr-only">Assistant: </span><Markdown text={item.text} /></div>
  </li>
);

/** A step the assistant takes, in plain words; the last one shows as running while the reply is still coming. */
export const ToolRow = ({ item, running }: { item: Of<"tool">; running: boolean }) => (
  <li className="ml-10 flex items-center gap-2 text-xs text-muted-foreground">
    {running ? <Icons.tool aria-hidden className="size-3.5 motion-safe:animate-pulse" /> : <Icons.check aria-hidden className="size-3.5" />}
    <span>{item.label}{running ? "…" : ""}</span>
  </li>
);

/** "Bot updated": what changed in plain words, the fields it touched, and Undo for the latest change. */
export function DraftRow({ item, canUndo, onUndo }: { item: Of<"draft">; canUndo: boolean; onUndo: () => void }) {
  return (
    <li className="ml-10 rounded-xl border bg-card p-3 text-sm">
      <p className="flex items-center gap-2 font-medium"><Icons.published aria-hidden className="size-4 text-ok" />{item.undone ? "Change undone" : "Bot updated"}</p>
      {item.summary && <Markdown text={item.summary} className={cn("mt-1 text-muted-foreground", item.undone && "line-through")} />}
      {item.changed.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Changed: {item.changed.map((k) => FIELD_LABEL[k] ?? k).join(", ")}</p>}
      {canUndo && !item.undone && <button type="button" onClick={onUndo} className={cn(btn, "mt-2 min-h-11 border text-sm hover:bg-surface-hover")}><Icons.undo aria-hidden className="size-4" />Undo</button>}
    </li>
  );
}

/** The assistant's one question with suggested replies (44 px tall); answered ones stay visible but inactive. */
export function AskRow({ item, active, onPick }: { item: Of<"ask">; active: boolean; onPick: (text: string) => void }) {
  // Answered: only the question stays; the choices collapse into the user's reply that follows.
  if (item.answered) return <li className="ml-10 text-sm font-medium text-muted-foreground">{item.question}</li>;
  return (
    <li className="ml-10 space-y-2">
      <Markdown text={item.question} className="text-sm font-medium" />
      {item.choices.length > 0 && (
        <ul aria-label="Suggested replies" className="flex flex-wrap gap-2">
          {item.choices.map((c, i) => (
            <li key={`${i}-${c}`}><button type="button" disabled={!active} onClick={() => onPick(c)} className="min-h-11 rounded-full border px-4 text-left text-sm hover:bg-surface-hover disabled:opacity-50">{c}</button></li>
          ))}
        </ul>
      )}
      {active && item.allowFree && <p className="text-xs text-muted-foreground">Or type your own answer below.</p>}
    </li>
  );
}

/** The assistant declined an off-task or abusive request: a calm notice, not an error. */
export const NoticeRow = ({ item }: { item: Of<"notice"> }) => (
  <li role="note" className="ml-10 flex items-start gap-2 rounded-xl border bg-muted p-3 text-sm"><Icons.info aria-hidden className="mt-0.5 size-4 shrink-0" /><Markdown text={item.text} /></li>
);

/** A failed reply in its own words, with Retry and the other things that make sense for that cause. */
export function ErrorRow({ item, admin, onRetry, onNewChat, children }: { item: Of<"error">; admin: boolean; onRetry: () => void; onNewChat?: () => void; children?: ReactNode }) {
  const v = assistantErrorView(item.code, item.message, item.retry, admin);
  return (
    <li role="alert" className="ml-10 rounded-xl border border-danger/30 bg-danger-bg p-3 text-sm text-danger">
      <p className="flex items-center gap-2 font-medium"><Icons.error aria-hidden className="size-4 shrink-0" />{v.title}</p>
      <p className="mt-1 break-words">{v.body}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {v.retry && <button type="button" onClick={onRetry} className={cn(btn, "border border-current")}><Icons.retry aria-hidden className="size-4" />Retry</button>}
        {v.newChat && onNewChat && <button type="button" onClick={onNewChat} className={cn(btn, "border border-current")}><Icons.retry aria-hidden className="size-4" />Start a new chat</button>}
        {v.signIn && <a href={loginHref("/build")} className={cn(btn, "border border-current")}><Icons.signIn aria-hidden className="size-4" />Sign in</a>}
        {v.advanced && <a href="/build/advanced" className={cn(btn, "border border-current")}>Open the advanced editor</a>}
        {v.settings && <a href="/admin/settings" className={cn(btn, "underline")}>Open Admin → Settings</a>}
        {children}
      </div>
    </li>
  );
}

/** Where older messages stop being sent to the assistant. */
export const ContextDivider = () => (
  <li role="separator" className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />Earlier messages are no longer sent to the assistant<span className="h-px flex-1 bg-border" /></li>
);
