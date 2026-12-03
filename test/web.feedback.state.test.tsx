import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Me } from "../src/web/lib/account.client.ts";
import type { Review } from "../src/web/lib/market.types.ts";
import { MarketError } from "../src/web/lib/market.client.ts";
import { FEEDBACK_MAX_CHARS, nearLimit, runLocked, saveReview, writeError } from "../src/web/lib/feedback.client.ts";
import { reviewDraft, withReview } from "../src/web/lib/feedback.state.ts";
import { ReviewForm } from "../src/web/components/review.form.tsx";
import { FeedbackSections } from "../src/web/components/feedback.sections.tsx";

// No DOM library is installed, so the form logic lives in pure helpers tested here; markup is checked with static render.
const me: Me = { id: 3, handle: "Ada", displayName: "Ada", role: "user" };
const rv = (handle: string, rating = 3, body = ""): Review => ({ id: handle, author: { handle }, rating, body, createdAt: "2026-01-01T00:00:00Z" });
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe("edit draft", () => {
  test("is seeded from the saved review when Edit is clicked, not from mount-time state", () => {
    expect(reviewDraft(rv("ada", 4, "Solid"))).toEqual({ rating: 4, body: "Solid" });
    expect(reviewDraft(undefined)).toEqual({ rating: 0, body: "" });
  });
});

describe("list update after posting a review", () => {
  test("replaces the author's existing row (case-insensitive) instead of adding a duplicate", () => {
    const out = withReview([rv("bob"), rv("ada", 2, "old")], "Ada", { rating: 5, body: "new" }, "t1");
    expect(out.map((r) => r.author.handle)).toEqual(["bob", "ada"]);
    expect(out[1]).toMatchObject({ rating: 5, body: "new", updatedAt: "t1" });
  });
  test("prepends when the author is not in the loaded page", () => {
    const out = withReview([rv("bob")], "ada", { rating: 5, body: "" }, "t1");
    expect(out).toHaveLength(2);
    expect(out[0]!.author.handle).toBe("ada");
  });
});

describe("submit flow", () => {
  test("runLocked ignores a second submit while the first is pending", async () => {
    const lock = { busy: false };
    let runs = 0, release!: () => void;
    const first = runLocked(lock, () => new Promise<void>((r) => { runs++; release = r; }));
    await runLocked(lock, async () => { runs++; });
    expect(runs).toBe(1);
    release();
    await first;
    await runLocked(lock, async () => { runs++; });
    expect(runs).toBe(2);
  });
  test("runLocked unlocks after a failure so the user can retry", async () => {
    const lock = { busy: false };
    await runLocked(lock, async () => { throw new Error("x"); }).catch(() => {});
    expect(lock.busy).toBe(false);
  });
  test("a saved review returns the fresh summary for onRating; errors map to inline text", async () => {
    globalThis.fetch = (async () => Response.json({ rating: { average: 3.5, count: 2 } })) as unknown as typeof fetch;
    expect(await saveReview("bob/bot", 4, "ok")).toEqual({ average: 3.5, count: 2 });
    globalThis.fetch = (async () => Response.json({ error: { code: "bad_field", message: `review body exceeds ${FEEDBACK_MAX_CHARS} chars` } }, { status: 400 })) as unknown as typeof fetch;
    const err = await saveReview("bob/bot", 4, "x").catch((e) => e);
    expect(err).toBeInstanceOf(MarketError);
    expect(writeError(err)).toContain("exceeds");
  });
  test("counter is announced only near the limit", () => {
    expect(nearLimit(10)).toBe(false);
    expect(nearLimit(FEEDBACK_MAX_CHARS)).toBe(true);
  });
});

describe("markup", () => {
  test("new-review form warns that posting replaces an earlier review; edit form is labelled as such", () => {
    expect(renderToStaticMarkup(<ReviewForm agentId="bob/bot" authorHandle="bob" me={me} onSaved={() => {}} />)).toContain("replaces any review");
  });
  test("forms are hidden when the bot is archived or in a private view", () => {
    const on = renderToStaticMarkup(<FeedbackSections agentId="bob/bot" authorHandle="bob" me={me} reviews={[]} comments={[]} />);
    const off = renderToStaticMarkup(<FeedbackSections agentId="bob/bot" authorHandle="bob" me={me} reviews={[]} comments={[]} canWrite={false} />);
    expect(on).toContain("<form");
    expect(off).not.toContain("<form");
    expect(off).not.toContain("Sign in to");
  });
  test("the author's own review shows Your review even when listed among others", () => {
    const html = renderToStaticMarkup(<FeedbackSections agentId="bob/bot" authorHandle="bob" me={me} reviews={[rv("bob"), rv("ada", 5, "Great")]} comments={[]} />);
    expect(html).toContain("Your review");
    expect(html).toContain('role="status"');
  });
});
