import { useState } from "react";
import type { Comment, Review } from "@/lib/market.types.ts";
import { shortDate } from "@/lib/format.ts";
import { ReportButton } from "@/components/report.button.tsx";
import { CommentEditor } from "@/components/comment.composer.tsx";
import { Icons } from "@/lib/icons.ts";

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Read-only reviews: rating, author, date, body. */
export function ReviewList({ reviews, meHandle }: { reviews: Review[]; meHandle?: string }) {
  if (!reviews.length) return <p className="text-sm text-muted-foreground">No reviews yet.</p>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {reviews.map((r) => (
        <li key={r.id} className="p-3 text-sm">
          <p className="font-medium">
            <span aria-label={`${r.rating} out of 5`}>{r.rating}/5</span> · {r.author.handle}
            <span className="ml-2 font-normal text-muted-foreground">{shortDate(r.createdAt)}</span>
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words">{r.body}</p>
          {!same(r.author.handle, meHandle) && <ReportButton kind="review" target={r.id} />}
        </li>
      ))}
    </ul>
  );
}

/** Comments (flat). Bodies render as text, never HTML; your own can be edited inline when `onEdited` is given. */
export function CommentList({ comments, meHandle, onEdited }: { comments: Comment[]; meHandle?: string; onEdited?: (id: string, body: string) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  if (!comments.length) return <p className="text-sm text-muted-foreground">No comments yet.</p>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {comments.map((c) => {
        const own = !!onEdited && same(c.author.handle, meHandle);
        return (
          <li key={c.id} className="p-3 text-sm">
            <p className="font-medium">{c.author.handle}<span className="ml-2 font-normal text-muted-foreground">{shortDate(c.createdAt)}{c.editedAt && " · edited"}</span></p>
            {editing === c.id
              ? <CommentEditor id={c.id} initial={c.body} onCancel={() => setEditing(null)} onSaved={(b) => { onEdited?.(c.id, b); setEditing(null); }} />
              : <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>}
            {own && editing !== c.id
              ? <button type="button" onClick={() => setEditing(c.id)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm text-muted-foreground underline hover:bg-surface-hover"><Icons.edit aria-hidden className="size-4" />Edit</button>
              : !own && <ReportButton kind="comment" target={c.id} />}
          </li>
        );
      })}
    </ul>
  );
}
