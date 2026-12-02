import type { Review } from "./market.types.ts";

const sameUser = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Form draft for editing: the saved review's values (read when Edit is clicked, so a late-loading session never shows a blank form). */
export const reviewDraft = (mine?: Pick<Review, "rating" | "body">) => ({ rating: mine?.rating ?? 0, body: mine?.body ?? "" });

/** Puts `review` in the list: replaces the author's existing row (one review per user), else prepends it. */
export function withReview(list: Review[], handle: string, review: { rating: number; body: string }, at: string): Review[] {
  const i = list.findIndex((r) => sameUser(r.author.handle, handle));
  if (i < 0) return [{ id: `new-${at}`, author: { handle }, ...review, createdAt: at }, ...list];
  return list.map((r, j) => (j === i ? { ...r, ...review, updatedAt: at } : r));
}
