import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import type { Comment, Review } from "@/lib/market.types.ts";
import { CommentList, ReviewList } from "@/components/feedback.list.tsx";
import { ReviewForm } from "@/components/review.form.tsx";
import { withReview } from "@/lib/feedback.state.ts";
import { CommentComposer } from "@/components/comment.composer.tsx";

const H2 = "mb-2 text-base font-semibold";
const now = () => new Date().toISOString();

/** Reviews and comments of a bot with their write forms; keeps the lists in local state so a new post shows at once. */
export function FeedbackSections({ agentId, authorHandle, me, reviews, comments, onRating, canWrite = true }: {
  agentId: string; authorHandle: string; me: Me | null; reviews: Review[]; comments: Comment[]; canWrite?: boolean;
  onRating?: (r: { average: number | null; count: number }) => void;
}) {
  const [rv, setRv] = useState(reviews);
  const [cm, setCm] = useState(comments);
  const mine = me ? rv.find((r) => r.author.handle.toLowerCase() === me.handle.toLowerCase()) : undefined;
  return (
    <>
      <section aria-labelledby="reviews-h" className="space-y-3">
        <h2 id="reviews-h" className={H2}>Reviews</h2>
        {canWrite && <ReviewForm agentId={agentId} authorHandle={authorHandle} me={me} mine={mine} onSaved={(rating, r) => {
          onRating?.(rating);
          setRv((list) => withReview(list, me!.handle, r, now()));
        }} />}
        <ReviewList reviews={rv} meHandle={me?.handle} />
      </section>
      <section aria-labelledby="comments-h" className="space-y-3">
        <h2 id="comments-h" className={H2}>Comments</h2>
        {canWrite && <CommentComposer agentId={agentId} me={me} onPosted={(id, body) => setCm((l) => [{ id, author: { handle: me!.handle }, body, createdAt: now() }, ...l])} />}
        <CommentList comments={cm} meHandle={me?.handle} onEdited={!canWrite ? undefined : (id, body) => setCm((l) => l.map((c) => (c.id === id ? { ...c, body, editedAt: now() } : c)))} />
      </section>
    </>
  );
}
