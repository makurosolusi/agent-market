import type { Comment, Review } from "@/lib/market.types.ts";
import { shortDate } from "@/lib/format.ts";
import { ReportButton } from "@/components/report.button.tsx";

/** Read-only reviews: rating, author, date, body. */
export function ReviewList({ reviews }: { reviews: Review[] }) {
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
          <ReportButton kind="review" target={r.id} />
        </li>
      ))}
    </ul>
  );
}

/** Read-only comments (flat). Bodies render as text, never HTML. */
export function CommentList({ comments }: { comments: Comment[] }) {
  if (!comments.length) return <p className="text-sm text-muted-foreground">No comments yet.</p>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {comments.map((c) => (
        <li key={c.id} className="p-3 text-sm">
          <p className="font-medium">{c.author.handle}<span className="ml-2 font-normal text-muted-foreground">{shortDate(c.createdAt)}</span></p>
          <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
          <ReportButton kind="comment" target={c.id} />
        </li>
      ))}
    </ul>
  );
}
