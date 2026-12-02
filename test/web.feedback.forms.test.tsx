import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Me } from "../src/web/lib/account.client.ts";
import type { Review } from "../src/web/lib/market.types.ts";
import { MarketError } from "../src/web/lib/market.client.ts";
import { editComment, FEEDBACK_MAX_CHARS, postComment, saveReview, writeError } from "../src/web/lib/feedback.client.ts";
import { ReviewForm, reviewGate } from "../src/web/components/review.form.tsx";
import { CommentComposer } from "../src/web/components/comment.composer.tsx";
import { CommentList, ReviewList } from "../src/web/components/feedback.list.tsx";

const me: Me = { id: 3, handle: "ada", displayName: "Ada", role: "user" };
const noop = () => {};
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const stub = (res: Response) => {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return res; }) as unknown as typeof fetch;
  return calls;
};
const mine: Review = { id: "7", author: { handle: "ada" }, rating: 4, body: "Solid", createdAt: "2026-01-01T00:00:00Z" };

describe("review form", () => {
  test("signed out: sign-in link, no form", () => {
    const html = renderToStaticMarkup(<ReviewForm agentId="bob/bot" authorHandle="bob" me={null} onSaved={noop} />);
    expect(html).toContain("Sign in to review");
    expect(html).toContain("/login?next=");
    expect(html).not.toContain("<form");
  });
  test("own bot: hidden with a note (case-insensitive)", () => {
    expect(reviewGate(me, "ADA")).toBe("own");
    const html = renderToStaticMarkup(<ReviewForm agentId="ada/bot" authorHandle="ada" me={me} onSaved={noop} />);
    expect(html).toContain("cannot review your own bot");
    expect(html).not.toContain("<form");
  });
  test("signed in: five radio stars, optional text, counter", () => {
    const html = renderToStaticMarkup(<ReviewForm agentId="bob/bot" authorHandle="bob" me={me} onSaved={noop} />);
    expect(html.match(/type="radio"/g)?.length).toBe(5);
    expect(html).toContain(`maxLength="${FEEDBACK_MAX_CHARS}"`);
    expect(html).toContain(`0/${FEEDBACK_MAX_CHARS}`);
    expect(html).toContain("Post review");
  });
  test("already reviewed: shows Your review with Edit", () => {
    const html = renderToStaticMarkup(<ReviewForm agentId="bob/bot" authorHandle="bob" me={me} mine={mine} onSaved={noop} />);
    expect(html).toContain("Your review");
    expect(html).toContain("Solid");
    expect(html).toContain("Edit");
    expect(html).not.toContain("<form");
  });
  test("saveReview PUTs rating and trimmed body and returns the summary", async () => {
    const calls = stub(Response.json({ rating: { average: 4.5, count: 2 } }));
    expect(await saveReview("bob/bot", 5, " great ")).toEqual({ average: 4.5, count: 2 });
    expect(calls[0]!.url).toBe("/v1/agents/bob/bot/review");
    expect(calls[0]!.init.method).toBe("PUT");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ rating: 5, body: "great" });
  });
  test("API errors surface with the API wording", async () => {
    stub(Response.json({ error: { code: "forbidden", message: "You cannot review your own agent" } }, { status: 403 }));
    const err = await saveReview("ada/bot", 5, "").catch((e) => e);
    expect(err).toBeInstanceOf(MarketError);
    expect(writeError(err)).toBe("You cannot review your own agent");
    expect(writeError(new MarketError(429, "rate_limited", "Too many reviews."))).toContain("Too many reviews. Please wait");
    expect(writeError(new MarketError(401, "unauthorized", "x"))).toContain("Sign in again");
  });
});

describe("comments", () => {
  test("signed out: sign-in link instead of a composer", () => {
    const html = renderToStaticMarkup(<CommentComposer agentId="bob/bot" me={null} onPosted={noop} />);
    expect(html).toContain("Sign in to comment");
    expect(html).not.toContain("<textarea");
  });
  test("signed in: textarea with counter and Post button", () => {
    const html = renderToStaticMarkup(<CommentComposer agentId="bob/bot" me={me} onPosted={noop} />);
    expect(html).toContain("<textarea");
    expect(html).toContain(`0/${FEEDBACK_MAX_CHARS}`);
    expect(html).toContain("Post comment");
  });
  test("postComment POSTs and editComment PATCHes the right endpoints", async () => {
    let calls = stub(Response.json({ id: "9" }, { status: 201 }));
    expect(await postComment("bob/bot", " hi ")).toBe("9");
    expect(calls[0]!.url).toBe("/v1/agents/bob/bot/comments");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ body: "hi" });
    calls = stub(new Response(null, { status: 204 }));
    await editComment("9", "edited");
    expect(calls[0]!.url).toBe("/v1/comments/9");
    expect(calls[0]!.init.method).toBe("PATCH");
  });
  test("Edit shows only on your own comments; others keep Report", () => {
    const list = [
      { id: "1", author: { handle: "ada" }, body: "mine", createdAt: "2026-01-01T00:00:00Z" },
      { id: "2", author: { handle: "bob" }, body: "theirs", createdAt: "2026-01-01T00:00:00Z" },
    ];
    const html = renderToStaticMarkup(<CommentList comments={list} meHandle="ada" onEdited={noop} />);
    expect(html.match(/>Edit</g)?.length).toBe(1);
    expect(html.match(/Report this comment/g)?.length).toBe(1);
    expect(renderToStaticMarkup(<ReviewList reviews={[mine]} meHandle="ada" />)).not.toContain("Report this review");
  });
});
