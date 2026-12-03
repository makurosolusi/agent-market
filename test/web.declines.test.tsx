import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { listLog, type LogItem } from "../src/web/lib/account.client.ts";
import { DECLINE_ACTION, DeclineTable } from "../src/web/pages/dev/declines.panel.tsx";

// test-only fixtures
const row = (id: number, actorId: number, reason: string): LogItem => ({ id, actorId, action: "assistant.decline", targetKind: "user", targetId: actorId, reason, createdAt: "2026-07-01T12:34:56.000Z" });
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe("assistant declines in /dev logs", () => {
  test("rows show user id, category and time, and nothing else", () => {
    const h = renderToStaticMarkup(<DeclineTable items={[row(1, 7, "off_topic"), row(2, 9, "harmful")]} />);
    expect(h).toContain(">User ID<");
    expect(h).toContain(">7<");
    expect(h).toContain("off_topic");
    expect(h).toContain("harmful");
    expect(h).toContain("2026-07-01 12:34:56");
    expect(h).not.toContain("assistant.decline");
  });

  test("no declines shows an empty state", () => {
    expect(renderToStaticMarkup(<DeclineTable items={[]} />)).toContain("No declines");
  });

  test("the list asks the moderation log for the decline action, with the cursor when paging", async () => {
    const urls: string[] = [];
    globalThis.fetch = ((u: string) => { urls.push(u); return Promise.resolve(Response.json({ items: [row(1, 7, "other")], nextCursor: null })); }) as unknown as typeof fetch;
    expect((await listLog(null, DECLINE_ACTION))?.items[0]?.reason).toBe("other");
    await listLog("abc", DECLINE_ACTION);
    await listLog();
    expect(urls).toEqual(["/v1/admin/moderation-log?action=assistant.decline", "/v1/admin/moderation-log?cursor=abc&action=assistant.decline", "/v1/admin/moderation-log"]);
  });
});
