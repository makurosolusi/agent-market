import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseAgentDetail } from "../src/contract/contract.validate.ts";
import { AgentDetailView } from "../src/web/components/agent.detail.view.tsx";
import { CommentList, ReviewList } from "../src/web/components/feedback.list.tsx";
import { LogPanel, QueuePanel, ReportsPanel } from "../src/web/components/mod.panels.tsx";
import { MyAgentsView } from "../src/web/components/my.agents.view.tsx";
import { ReportButton } from "../src/web/components/report.button.tsx";
import { AboutPage } from "../src/web/pages/about.page.tsx";
import { fileReport, getMe, listReports, resolveReport } from "../src/web/lib/account.client.ts";
import { isAdmin } from "../src/web/components/require.role.tsx";
import { MarketError } from "../src/web/lib/market.client.ts";

const noop = () => {};
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const stubFetch = (res: Response) => {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return res; }) as unknown as typeof fetch;
  return calls;
};

describe("moderation panels", () => {
  test("queue shows agent, version, reason and scan findings with Approve and Reject (44 px targets)", () => {
    const html = renderToStaticMarkup(<QueuePanel onApprove={noop} onReject={noop} items={[{ id: 7, agent: "alice/rev", version: "1.0.0", reason: "first-publishes", createdAt: "2026-07-01T00:00:00Z", scan: { findings: [{ rule: "url", line: 12, message: "URL outside allowlist" }] } }]} />);
    expect(html).toContain("alice/rev");
    expect(html).toContain("v1.0.0");
    expect(html).toContain("first-publishes");
    expect(html).toContain("line 12: URL outside allowlist");
    expect(html).toContain(">Approve<");
    expect(html).toContain(">Reject<");
    expect(html.match(/min-h-11/g)!.length).toBeGreaterThanOrEqual(2);
  });
  test("empty states say what comes next", () => {
    expect(renderToStaticMarkup(<QueuePanel items={[]} onApprove={noop} onReject={noop} />)).toContain("The review queue is empty");
    expect(renderToStaticMarkup(<ReportsPanel items={[]} onResolve={noop} />)).toContain("No open reports");
    expect(renderToStaticMarkup(<LogPanel items={[]} />)).toContain("Nothing logged yet");
  });
  test("reports show target, reason, note and both resolve actions; log shows actor and reason", () => {
    const r = renderToStaticMarkup(<ReportsPanel onResolve={noop} items={[{ id: 3, target: "evil/x", targetKind: "agent", reason: "malicious", note: "reads ~/.ssh", createdAt: "2026-07-02T00:00:00Z" }]} />);
    for (const s of ["evil/x", "malicious", "reads ~/.ssh", "Mark actioned", "Dismiss"]) expect(r).toContain(s);
    const l = renderToStaticMarkup(<LogPanel items={[{ id: 1, actorId: null, action: "auto-unlist", targetKind: "agent", targetId: 4, reason: "3 open reports", createdAt: "2026-07-02T00:00:00Z" }, { id: 2, actorId: 9, action: "approve", targetKind: "version", targetId: 5, reason: null, createdAt: "2026-07-02T00:00:00Z" }]} />);
    expect(l).toContain("auto-unlist");
    expect(l).toContain("system");
    expect(l).toContain("user #9");
  });
});

describe("My agents", () => {
  const agents = [{
    id: "dana/mine", title: "Mine", status: "listed", latestVersion: "1.1.0",
    versions: [
      { version: "1.1.0", createdAt: "2026-07-03T00:00:00Z", yanked: null, review: null },
      { version: "1.0.0", createdAt: "2026-07-01T00:00:00Z", yanked: { at: "2026-07-02T00:00:00Z", reason: "bug" }, review: "approved" as const },
      { version: "0.9.0", createdAt: "2026-06-30T00:00:00Z", yanked: null, review: "pending" as const },
    ],
  }];
  test("live versions get a Yank button; yanked and queued ones do not", () => {
    const html = renderToStaticMarkup(<MyAgentsView agents={agents} onYank={noop} />);
    expect(html).toContain("Yank v1.1.0");
    expect(html).not.toContain("Yank v1.0.0");
    expect(html).not.toContain("Yank v0.9.0");
    expect(html).toContain("Yanked 2026-07-02: bug");
    expect(html).toContain("Waiting for review");
  });
  test("no agents: points to the builder", () => {
    expect(renderToStaticMarkup(<MyAgentsView agents={[]} onYank={noop} />)).toContain('href="/build"');
  });
});

describe("Report buttons", () => {
  test("agent detail, reviews and comments each carry a Report button", () => {
    const detail = parseAgentDetail(JSON.parse(JSON.stringify(require("../fixtures/api/v1/agents/acme/code-reviewer.json"))));
    const extras = { reviews: [{ id: "5", author: { handle: "bob" }, rating: 4, body: "ok", createdAt: "2026-07-02T00:00:00Z" }], comments: [{ id: "6", author: { handle: "cy" }, body: "hi", createdAt: "2026-07-02T00:00:00Z" }], hirers: [] };
    expect(renderToStaticMarkup(<AgentDetailView agent={detail} extras={extras} marketUrl="https://m.test" />)).toContain("Report this agent");
    expect(renderToStaticMarkup(<ReviewList reviews={extras.reviews} />)).toContain('aria-label="Report this review"');
    expect(renderToStaticMarkup(<CommentList comments={extras.comments} />)).toContain('aria-label="Report this comment"');
    expect(renderToStaticMarkup(<ReportButton kind="agent" target="a/b" />)).toContain("min-h-11");
  });
  test("fileReport posts kind, target, reason and a trimmed note to /v1/reports", async () => {
    const calls = stubFetch(Response.json({ id: "1" }, { status: 201 }));
    await fileReport("review", "5", "spam", "  buy now  ");
    expect(calls[0]!.url).toBe("/v1/reports");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ kind: "review", target: "5", reason: "spam", note: "buy now" });
  });
  test("a signed-out report surfaces the API error", async () => {
    stubFetch(Response.json({ error: { code: "unauthorized", message: "Sign in" } }, { status: 401 }));
    await expect(fileReport("agent", "a/b", "spam", "")).rejects.toMatchObject({ status: 401, code: "unauthorized" });
  });
});

describe("account client", () => {
  test("getMe: 401 means nobody is signed in; other failures throw; only admin and super_admin count as admins", async () => {
    stubFetch(Response.json({ error: { code: "unauthorized", message: "x" } }, { status: 401 }));
    expect(await getMe()).toBeNull();
    stubFetch(Response.json({ error: { code: "internal", message: "x" } }, { status: 500 }));
    await expect(getMe()).rejects.toBeInstanceOf(MarketError);
    const me = (role: "user" | "admin" | "super_admin") => ({ id: 1, handle: "h", displayName: "h", role });
    expect([isAdmin(null), isAdmin(me("user")), isAdmin(me("admin")), isAdmin(me("super_admin"))]).toEqual([false, false, true, true]);
  });
  test("admin calls hit the right URLs; 204 resolves to null", async () => {
    const calls = stubFetch(new Response(null, { status: 204 }));
    expect(await resolveReport(4, "dismissed")).toBeNull();
    expect(calls[0]!.url).toBe("/v1/admin/reports/4/resolve");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ outcome: "dismissed" });
    const next = stubFetch(Response.json({ items: [], nextCursor: null }));
    await listReports("abc d");
    expect(next[0]!.url).toBe("/v1/admin/reports?cursor=abc%20d");
  });
});

describe("privacy copy", () => {
  test("states counts are public, names opt-in, and no IPs stored", () => {
    const html = renderToStaticMarkup(<AboutPage />);
    expect(html).toContain("Download counts are public");
    expect(html).toContain("Names are opt-in");
    expect(html).toContain("No IP addresses are stored");
    expect(html).not.toMatch(/verified safe|\bsafe\b/i);
  });
});
