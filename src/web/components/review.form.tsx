import { useRef, useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import type { Review } from "@/lib/market.types.ts";
import { FEEDBACK_MAX_CHARS, nearLimit, runLocked, saveReview, writeError } from "@/lib/feedback.client.ts";
import { reviewDraft } from "@/lib/feedback.state.ts";
import { Icons } from "@/lib/icons.ts";
import { loginHref } from "@/lib/path.route.ts";
import { cn } from "@/lib/cn.ts";

const btn = "inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-medium";
const STARS = [1, 2, 3, 4, 5] as const;

/** Whether the form must be replaced by a note: "signed-out", "own" bot, or null when the visitor may review. */
export const reviewGate = (me: Me | null, authorHandle: string) =>
  !me ? "signed-out" : me.handle.toLowerCase() === authorHandle.toLowerCase() ? "own" : null;

/** Accessible 1-5 star radio group (arrow keys move the choice natively). */
export function StarInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <fieldset className="flex items-center gap-1">
      <legend className="mb-1 text-sm font-medium">Your rating</legend>
      {STARS.map((n) => (
        <label key={n} className="relative inline-flex size-11 cursor-pointer items-center justify-center rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange(n)} className="peer sr-only" aria-label={`${n} ${n === 1 ? "star" : "stars"}`} />
          <Icons.star aria-hidden className={cn("size-6", n <= value ? "fill-current text-warn" : "text-muted-foreground")} />
        </label>
      ))}
    </fieldset>
  );
}

/** Review form for a bot page: sign-in prompt, own-bot note, or a star + text form that PUTs one editable review per user. */
export function ReviewForm({ agentId, authorHandle, me, mine, onSaved }: {
  agentId: string; authorHandle: string; me: Me | null; mine?: Review;
  onSaved: (rating: { average: number | null; count: number }, review: { rating: number; body: string }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const lock = useRef({ busy: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const gate = reviewGate(me, authorHandle);
  if (gate === "signed-out") {
    const next = typeof location === "undefined" ? "/" : `${location.pathname}${location.search}`;
    return <a href={loginHref(next)} className={cn(btn, "border hover:bg-surface-hover")}><Icons.signIn aria-hidden className="size-4" />Sign in to review</a>;
  }
  if (gate === "own") return <p className="text-sm text-muted-foreground">You cannot review your own bot.</p>;

  const saved = <p role="status" className="text-sm text-ok">{done ? "Review saved." : ""}</p>;
  if (mine && !editing) {
    return (
      <div className="rounded-xl border bg-card p-3 text-sm">
        <p className="font-medium">Your review: <span aria-label={`${mine.rating} out of 5`}>{mine.rating}/5</span></p>
        {mine.body && <p className="mt-1 whitespace-pre-wrap break-words">{mine.body}</p>}
        {saved}
        <button type="button" onClick={() => { const d = reviewDraft(mine); setRating(d.rating); setBody(d.body); setError(null); setDone(false); setEditing(true); }} className={cn(btn, "-ml-4 mt-1 underline")}><Icons.edit aria-hidden className="size-4" />Edit</button>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating < 1) return setError("Choose a star rating from 1 to 5.");
    await runLocked(lock.current, async () => {
      setBusy(true); setError(null);
      try {
        onSaved(await saveReview(agentId, rating, body), { rating, body: body.trim() });
        setEditing(false); setDone(true);
      } catch (err) {
        setError(writeError(err));
      } finally {
        setBusy(false);
      }
    });
  };
  return (
    <form onSubmit={submit} aria-label={mine ? "Edit your review" : "Write a review"} className="space-y-2 rounded-xl border bg-card p-3">
      <StarInput value={rating} onChange={setRating} />
      <label className="block text-sm font-medium">Review (optional)
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={FEEDBACK_MAX_CHARS} rows={3} className="mt-1 block w-full rounded-md border border-input bg-background p-3 text-sm font-normal" />
      </label>
      <p className="text-xs text-muted-foreground" aria-live={nearLimit(body.length) ? "polite" : "off"}>{body.length}/{FEEDBACK_MAX_CHARS}</p>
      {!mine && <p className="text-xs text-muted-foreground">Posting replaces any review you already left on this bot.</p>}
      {error && <p role="alert" className="flex items-center gap-2 text-sm text-danger"><Icons.error aria-hidden className="size-4 shrink-0" />{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={cn(btn, "bg-primary text-primary-foreground disabled:opacity-60")}><Icons.send aria-hidden className="size-4" />{busy ? "Saving…" : mine ? "Update review" : "Post review"}</button>
        {mine && <button type="button" onClick={() => { setEditing(false); setError(null); }} className={btn}>Cancel</button>}
      </div>
    </form>
  );
}
