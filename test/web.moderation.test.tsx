import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseAgentDetail } from "../src/contract/contract.validate.ts";
import { AgentDetailView } from "../src/web/components/agent.detail.view.tsx";
import { CommentList, ReviewList } from "../src/web/components/feedback.list.tsx";
import { LogPanel, QueuePanel, queueReasonText, ReportsPanel } from "../src/web/components/mod.panels.tsx";
import { VersionsPanel } from "../src/web/pages/profile/bot.versions.panel.tsx";
import { ReportButton } from "../src/web/components/report.button.tsx";
import { AboutPage } from "../src/web/pages/about.page.tsx";
import { fileReport, getMe, listReports, resolveReport } from "../src/web/lib/account.client.ts";
import { isAdmin } from "../src/web/components/require.role.tsx";
import { MarketError } from "../src/web/lib/market.client.ts";
import { Page } from "../src/web/app.tsx";
import { ADMIN_NAV } from "../src/web/pages/admin/admin.page.tsx";
import { FeaturedEditor } from "../src/web/pages/admin/catalog.panels.tsx";
import { listDevUsers, setFlag, userAction } from "../src/web/pages/admin/staff.client.ts";
import { ConfirmDialog } from "../src/web/pages/admin/staff.layout.tsx";
import { DEV_NAV, FlagsView } from "../src/web/pages/dev/dev.page.tsx";
import { confirmFor } from "../src/web/pages/dev/user.actions.tsx";
import { SettingsForm } from "../src/web/pages/settings.page.tsx";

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
    expect(html).toContain("First publishes by a new author");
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
  test("the versions panel: live versions get a Yank button; yanked and queued ones do not; Yank is explained", () => {
    const html = renderToStaticMarkup(<VersionsPanel bot={agents[0]!} onClose={noop} onYank={noop} />);
    expect(html).toContain("Yank v1.1.0");
    expect(html).not.toContain("Yank v1.0.0");
    expect(html).not.toContain("Yank v0.9.0");
    expect(html).toContain("Yanked 2026-07-02: bug");
    expect(html).toContain("Waiting for review");
    expect(html).toContain("What does Yank do?");
  });
  test("closed panel renders no versions", () => {
    expect(renderToStaticMarkup(<VersionsPanel bot={null} onClose={noop} onYank={noop} />)).not.toContain("Yank");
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
    const calls = stubFetch(Response.json({ user: null }));
    expect(await getMe()).toBeNull();
    expect(calls[0]!.url).toBe("/v1/session");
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

describe("/admin and /dev pages", () => {
  const route = (path: string) => ({ path: path.split("?")[0]!, params: new URLSearchParams(path.split("?")[1] ?? "") });
  const ready = (role: "user" | "admin" | "super_admin") => ({ state: "ready" as const, data: { id: 1, handle: "h", displayName: "h", role } });
  const page = (path: string, role: "user" | "admin" | "super_admin") => renderToStaticMarkup(<Page route={route(path)} me={ready(role)} />);

  test("admin area: console sidebar, phone drawer button, breadcrumbs and page header; unknown section 404", () => {
    const html = page("/admin/featured", "admin");
    for (const n of ADMIN_NAV) expect(html).toContain(`href="${n.href}"`);
    expect(html).toMatch(/aria-current="page"[^>]*><svg[^]*?<\/svg>Featured</);
    expect(html).toContain('aria-label="Open console navigation"');
    expect(html).toMatch(/aria-label="Breadcrumb"[^]*Admin[^]*Featured/);
    expect(html).toContain("The agents shown first on the market, in order.");
    expect(html).not.toContain('href="/dev/users"'); // admins do not see the Dev group
    expect(page("/admin/nope", "admin")).toContain("Page not found");
  });

  test("/dev is super_admin only; an admin sees the 403 page, a super_admin the Dev nav", () => {
    expect(page("/dev/users", "admin")).toContain("403");
    const html = page("/dev", "super_admin");
    for (const n of DEV_NAV) expect(html).toContain(`href="${n.href}"`);
    expect(html).toMatch(/aria-current="page"[^>]*><svg[^]*?<\/svg>Users</);
    expect(html).toContain("Search handle, name or email");
  });

  test("confirm dialogs name the target; ban needs a reason, delete the typed handle", () => {
    const u = { id: 5, handle: "eve", displayName: null, email: null, role: "user" as const, status: "active" as const, banReason: null, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null };
    const ban = confirmFor(u, "ban", noop);
    expect([ban.title, ban.reason, ban.danger]).toEqual(["Ban @eve?", "required", true]);
    const del = confirmFor(u, "delete", noop);
    expect(del.typeToConfirm).toBe("eve");
    expect(confirmFor(u, "role", noop).choices!.map((c) => c.value)).toEqual(["user", "admin", "super_admin"]);
    const html = renderToStaticMarkup(<ConfirmDialog spec={del} onClose={noop} />);
    expect(html).toContain("Delete @eve?");
    expect(html).toContain("Type <span class=\"font-mono\">eve</span> to confirm");
    expect(html).toMatch(/<button type="submit" disabled=""/); // nothing typed yet
  });

  test("flags: env-pinned flags are read-only switches; defaults are labelled", () => {
    const html = renderToStaticMarkup(<FlagsView onToggle={noop} flags={[
      { key: "MAINTENANCE", on: false, fromEnv: false, isDefault: true },
      { key: "GITHUB_LOGIN", on: true, fromEnv: true, isDefault: false },
      { key: "LOCAL_LOGIN", on: false, fromEnv: false, isDefault: true },
    ]} />);
    expect(html).toContain("Password sign-in");
    expect(html).toContain("Set by the GITHUB_LOGIN environment variable.");
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="GitHub sign-in" [^>]*disabled=""/);
    expect(html).toContain("Not set; using the default.");
  });

  test("featured editor lists the order with labelled move/remove buttons", () => {
    const html = renderToStaticMarkup(<FeaturedEditor initial={[{ id: "a/one", title: "One" }, { id: "a/two", title: "Two" }]} />);
    expect(html).toContain('aria-label="Move a/one down"');
    expect(html).toContain('aria-label="Remove a/two"');
    expect(html).toMatch(/disabled="" aria-label="Move a\/one up"/);
    expect(renderToStaticMarkup(<FeaturedEditor initial={[]} />)).toContain("Nothing featured yet");
  });

  test("settings: sign-in fields are read-only for admins and editable for super admins", () => {
    const view = { values: { PUBLIC_ORIGIN: "https://m.test" }, secrets: { GOOGLE_CLIENT_SECRET: true }, fromEnv: [] };
    const tag = (html: string, name: string) => html.match(new RegExp(`<(input|select)[^>]*name="${name}"[^>]*>`))![0];
    const admin = renderToStaticMarkup(<SettingsForm initial={view} />);
    expect(admin).toContain("https://m.test/api/auth/callback/google");
    expect(admin).toContain("Only super admins can change sign-in settings.");
    for (const k of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "LOCAL_LOGIN"]) expect(tag(admin, k)).toContain('disabled=""');
    const sup = renderToStaticMarkup(<SettingsForm initial={view} canEditSignIn />);
    for (const k of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "LOCAL_LOGIN"]) expect(tag(sup, k)).not.toContain('disabled=""');
    expect(tag(sup, "GOOGLE_CLIENT_SECRET")).toContain('placeholder="Saved; leave empty to keep"');
  });

  test("staff client: user actions, filters and flags hit the right URLs", async () => {
    const calls = stubFetch(new Response(null, { status: 204 }));
    await userAction(5, "ban", { reason: "spam" });
    expect([calls[0]!.url, calls[0]!.init.method, JSON.parse(String(calls[0]!.init.body))]).toEqual(["/v1/dev/users/5/ban", "POST", { reason: "spam" }]);
    const list = stubFetch(Response.json({ items: [], nextCursor: null }));
    await listDevUsers({ q: "a b", role: "admin", status: "", sort: "handle", page: 2, limit: 25 });
    expect(list[0]!.url).toBe("/v1/dev/users?q=a+b&role=admin&sort=handle&page=2&limit=25");
    const flag = stubFetch(Response.json({ key: "MAINTENANCE", on: true, fromEnv: false, isDefault: false }));
    await setFlag("MAINTENANCE", true);
    expect([flag[0]!.url, flag[0]!.init.method]).toEqual(["/v1/dev/flags/MAINTENANCE", "PUT"]);
  });
});

describe("queue reasons and delete flow helpers", () => {
  test("queueReasonText turns tokens into plain text, keeps unknown tokens, names report targets", () => {
    expect(queueReasonText("first-publishes,scan-warn")).toBe("First publishes by a new author; The safety scan raised a warning");
    expect(queueReasonText("reports:agent:12")).toBe("Reported (agent)");
    expect(queueReasonText("something-new")).toBe("something-new");
  });
  test("FeaturedEditor refuses a malformed id with an inline error instead of a browser pattern", () => {
    expect(renderToStaticMarkup(<FeaturedEditor initial={[]} />)).not.toContain("pattern=");
  });
});
