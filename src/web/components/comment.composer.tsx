import { useRef, useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { editComment, FEEDBACK_MAX_CHARS, nearLimit, postComment, runLocked, writeError } from "@/lib/feedback.client.ts";
import { Icons } from "@/lib/icons.ts";
import { loginHref } from "@/lib/path.route.ts";
import { cn } from "@/lib/cn.ts";

const btn = "inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-medium";

/** Textarea + counter + submit shared by the composer and the inline editor; `submit` throws on API errors. */
function CommentForm({ label, initial, cta, onCancel, submit }: { label: string; initial: string; cta: string; onCancel?: () => void; submit: (body: string) => Promise<void> }) {
  const [body, setBody] = useState(initial);
  const lock = useRef({ busy: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return setError("Write something first.");
    await runLocked(lock.current, async () => {
      setBusy(true); setError(null); setDone(false);
      try {
        await submit(body);
        if (!initial) setBody("");
        setDone(true);
      } catch (err) {
        setError(writeError(err));
      } finally {
        setBusy(false);
      }
    });
  };
  return (
    <form onSubmit={go} aria-label={label} className="space-y-2">
      <textarea aria-label={label} value={body} onChange={(e) => setBody(e.target.value)} maxLength={FEEDBACK_MAX_CHARS} rows={3} className="block w-full rounded-md border border-input bg-background p-3 text-sm" />
      <p className="text-xs text-muted-foreground" aria-live={nearLimit(body.length) ? "polite" : "off"}>{body.length}/{FEEDBACK_MAX_CHARS}</p>
      {error && <p role="alert" className="flex items-center gap-2 text-sm text-danger"><Icons.error aria-hidden className="size-4 shrink-0" />{error}</p>}
      <p role="status" className="text-sm text-ok">{done && !onCancel ? "Comment posted." : ""}</p>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={cn(btn, "bg-primary text-primary-foreground disabled:opacity-60")}><Icons.send aria-hidden className="size-4" />{busy ? "Sending…" : cta}</button>
        {onCancel && <button type="button" onClick={onCancel} className={btn}>Cancel</button>}
      </div>
    </form>
  );
}

/** "Add a comment" box for a bot page; signed-out visitors get a sign-in link back to this page. `onPosted` receives the new comment id and its text. */
export function CommentComposer({ agentId, me, onPosted }: { agentId: string; me: Me | null; onPosted: (id: string, body: string) => void }) {
  if (!me) {
    const next = typeof location === "undefined" ? "/" : `${location.pathname}${location.search}`;
    return <a href={loginHref(next)} className={cn(btn, "border hover:bg-surface-hover")}><Icons.signIn aria-hidden className="size-4" />Sign in to comment</a>;
  }
  return <CommentForm label="Add a comment" initial="" cta="Post comment" submit={async (b) => onPosted(await postComment(agentId, b), b.trim())} />;
}

/** Inline editor for your own comment (PATCH). */
export function CommentEditor({ id, initial, onSaved, onCancel }: { id: string; initial: string; onSaved: (body: string) => void; onCancel: () => void }) {
  return <CommentForm label="Edit your comment" initial={initial} cta="Save" onCancel={onCancel} submit={async (b) => { await editComment(id, b); onSaved(b.trim()); }} />;
}
