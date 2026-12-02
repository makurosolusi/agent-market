import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import type { Comment, Review } from "@/lib/market.types.ts";
import { CommentList, ReviewList } from "@/components/feedback.list.tsx";
import { ReviewForm } from "@/components/review.form.tsx";
import { CommentComposer } from "@/components/comment.composer.tsx";

const H2 = "mb-2 text-base font-semibold";
const now = () => new Date().toISOString();

/** Reviews and comments of a bot with their write forms; keeps the lists in local state so a new post shows at once. */
export function FeedbackSections({ agentId, authorHandle, me, reviews, comments, onRating }: {
  agentId: string; authorHandle: string; me: Me | null; reviews: Review[]; comments: Comment[];
  onRating?: (r: { average: number | null; count: number }) => void;
}) {
  const [rv, setRv] = useState(reviews);
  const [cm, setCm] = useState(comments);
  const mine = me ? rv.find((r) => r.author.handle.toLowerCase() === me.handle.toLowerCase()) : undefined;
  return (
    <>
      <section aria-labelledby="reviews-h" className="space-y-3">
        <h2 id="reviews-h" className={H2}>Reviews</h2>
        <ReviewForm agentId={agentId} authorHandle={authorHandle} me={me} mine={mine} onSaved={(rating, r) => {
          onRating?.(rating);
          setRv((list) => mine
            ? list.map((x) => (x === mine ? { ...x, ...r, updatedAt: now() } : x))
            : [{ id: `new-${Date.now()}`, author: { handle: me!.handle }, ...r, createdAt: now() }, ...list]);
        }} />
        <ReviewList reviews={rv} meHandle={me?.handle} />
      </section>
      <section aria-labelledby="comments-h" className="space-y-3">
        <h2 id="comments-h" className={H2}>Comments</h2>
        <CommentComposer agentId={agentId} me={me} onPosted={(id, body) => setCm((l) => [{ id, author: { handle: me!.handle }, body, createdAt: now() }, ...l])} />
        <CommentList comments={cm} meHandle={me?.handle} onEdited={(id, body) => setCm((l) => l.map((c) => (c.id === id ? { ...c, body, editedAt: now() } : c)))} />
      </section>
    </>
  );
}
