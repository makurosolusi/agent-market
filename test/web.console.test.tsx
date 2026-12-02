import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Page } from "../src/web/app.tsx";
import { addTeamMember, removeInvite, setFlag, type DevUser, type UserDetail, type UserPage } from "../src/web/pages/admin/staff.client.ts";
import { ConfirmDialog, confirmBlocked } from "../src/web/pages/admin/staff.layout.tsx";
import { blockFor, bulkConfirm, confirmFor, rowMenu } from "../src/web/pages/dev/user.actions.tsx";
import { UserSheetBody, AuditTimeline } from "../src/web/pages/dev/user.sheet.tsx";
import { filtersOf, Pagination, usersHref, UsersTable, UsersToolbar } from "../src/web/pages/dev/users.page.tsx";
import { InviteForm, revokeConfirm, TeamView } from "../src/web/pages/dev/team.page.tsx";
import { flagConfirm, flagRisk } from "../src/web/pages/dev/flags.page.tsx";
import { inRange } from "../src/web/pages/dev/logs.page.tsx";

const noop = () => {};
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const stubFetch = (res: () => Response) => {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return res(); }) as unknown as typeof fetch;
  return calls;
};

// test-only fixtures
const at = "2026-11-01T00:00:00Z";
const u = (id: number, handle: string, more: Partial<DevUser> = {}): DevUser =>
  ({ id, handle, displayName: null, email: `${handle}@example.test`, role: "user", status: "active", banReason: null, createdAt: at, lastLoginAt: null, bots: 0, ...more });
const root = u(1, "root", { role: "super_admin" });
const eve = u(5, "eve", { bots: 3 });
const pat = u(6, "pat", { status: "banned", banReason: "spam" });
const me = { id: 1, handle: "root", displayName: "root", role: "super_admin" as const };
const page: UserPage = {
  items: [root, eve, pat], total: 58, activeSuperAdmins: 1,
  facets: { role: { user: 56, admin: 1, super_admin: 1 }, status: { active: 55, banned: 2, deactivated: 1 } },
};

describe("users table: filters, sort, pagination", () => {
  test("filters come from the URL with defaults, and links drop defaults", () => {
    const f = filtersOf(new URLSearchParams("q=ev&role=user&page=3&size=10&sort=handle"));
    expect(f).toEqual({ q: "ev", role: "user", status: "", sort: "handle", page: 3, size: 10 });
    expect(filtersOf(new URLSearchParams("size=999")).size).toBe(25);
    expect(usersHref(filtersOf(new URLSearchParams()))).toBe("/dev/users");
    expect(usersHref({ ...f, page: 1 }, { user: "5" })).toBe("/dev/users?q=ev&role=user&sort=handle&size=10&user=5");
  });
  test("toolbar: facet chips with counts, the active one pressed; sort select; clear filters", () => {
    const html = renderToStaticMarkup(<UsersToolbar f={filtersOf(new URLSearchParams("status=banned"))} facets={page.facets} set={noop} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Banned<span[^>]*>2</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Super admin<span[^>]*>1</);
    expect(html).toContain('<option value="-last">Recently signed in</option>');
    expect(html).toContain("Clear filters");
  });
  test("pagination: range, page count, previous disabled on page 1", () => {
    const html = renderToStaticMarkup(<Pagination f={filtersOf(new URLSearchParams("page=2"))} total={58} set={noop} />);
    expect(html).toContain("Showing 26–50 of 58");
    expect(html).toContain("Page 2 of 3");
    const first = renderToStaticMarkup(<Pagination f={filtersOf(new URLSearchParams())} total={58} set={noop} />);
    expect(first).toMatch(/disabled=""[^>]*aria-label="Previous page"/);
  });
  test("rows: avatar, name + handle, email, role and status badges, bots; phone cards too; your own checkbox is disabled", () => {
    const html = renderToStaticMarkup(<UsersTable data={page} me={{ id: 1, handle: "root", displayName: "root", role: "super_admin" }} selected={new Set([5])} onSelect={noop} open={noop} ask={noop} />);
    for (const s of ["@eve", "eve@example.test", "Super admin", "Banned", 'aria-label="Actions for @eve"', 'aria-label="Users"']) expect(html).toContain(s);
    expect(html).toMatch(/aria-label="Select @root"[^>]*disabled=""/);
    expect(html).toContain("bulk actions skip your own account");
    expect(html).toMatch(/aria-label="Select @eve"[^>]*checked=""/);
  });
});

describe("user detail sheet", () => {
  const detail: UserDetail = { user: pat, sessions: 2, bots: [{ id: "pat/helper", title: "Helper", status: "unlisted" }], activeSuperAdmins: 1 };
  test("the URL ?user= opens the sheet", () => {
    const html = renderToStaticMarkup(<Page route={{ path: "/dev/users", params: new URLSearchParams("user=6") }} me={{ state: "ready", data: { id: 1, handle: "root", displayName: "root", role: "super_admin" } }} />);
    expect(html).toContain('aria-label="User details"');
  });
  test("profile, sessions, bots and the audit trail with actor and reason", () => {
    const audit = <AuditTimeline items={[{ id: 9, actorId: 1, actorHandle: "root", action: "user.ban", targetKind: "user", targetId: 6, reason: "spam", createdAt: at }]} />;
    const html = renderToStaticMarkup(<UserSheetBody d={detail} me={me} ask={noop} audit={audit} />);
    for (const s of ["Active sessions", ">2<", "pat/helper", "Audit trail", "Banned", "by @root", "spam", ">Unban<"]) expect(html).toContain(s);
  });
});

describe("destructive dialogs", () => {
  test("ban needs a reason: the button stays disabled until one is given", () => {
    const ban = confirmFor(eve, "ban", noop);
    expect(renderToStaticMarkup(<ConfirmDialog spec={ban} onClose={noop} />)).toMatch(/<button type="submit" disabled=""/);
    expect(confirmBlocked(ban, { reason: " ", typed: "", choice: "" })).toBe("A reason is required.");
    expect(confirmBlocked(ban, { reason: "spam", typed: "", choice: "" })).toBeNull();
  });
  test("delete requires typing the handle exactly", () => {
    const del = confirmFor(eve, "delete", noop);
    expect(renderToStaticMarkup(<ConfirmDialog spec={del} onClose={noop} />)).toContain('Type <span class="font-mono">eve</span> to confirm');
    expect(confirmBlocked(del, { reason: "", typed: "Eve", choice: "" })).toBe("Type eve to confirm.");
    expect(confirmBlocked(del, { reason: "", typed: "eve", choice: "" })).toBeNull();
  });
  test("bulk confirm names the count; bulk ban needs a reason", () => {
    const b = bulkConfirm(3, "ban", noop);
    expect([b.title, b.confirmLabel, b.reason]).toEqual(["Ban 3 users?", "Ban 3 users", "required"]);
    expect(bulkConfirm(1, "signout", noop).title).toBe("Sign out everywhere 1 user?");
  });
});

describe("guards", () => {
  test("demoting the last active super admin is blocked with an explanation", () => {
    const role = confirmFor(root, "role", noop, 1, "admin");
    const why = role.blockedBy!("admin")!;
    expect(why).toContain("@root is the only active super admin");
    expect(role.blockedBy!("super_admin")).toBeNull();
    const html = renderToStaticMarkup(<ConfirmDialog spec={role} onClose={noop} />);
    expect(html).toContain("only active super admin");
    expect(html).toMatch(/<button type="submit" disabled=""/);
    expect(confirmFor(root, "role", noop, 2).blockedBy!("admin")).toBeNull();
    expect(blockFor(root, { id: 99 }, "ban", 1)).toContain("only active super admin");
  });
  test("your own row: actions that would lock you out are inert and say why", () => {
    const items = rowMenu(root, me, 2, noop, noop);
    const why = Object.fromEntries(items.map((i) => [i.label, i.disabledReason ?? null]));
    expect(why["View details"]).toBeNull();
    for (const l of ["Change role…", "Ban…", "Deactivate…", "Sign out everywhere", "Delete…"]) expect(why[l]).toBeString();
    expect(rowMenu(eve, me, 2, noop, noop).every((i) => !i.disabledReason)).toBe(true);
    const html = renderToStaticMarkup(<UserSheetBody d={{ user: root, sessions: 1, bots: [], activeSuperAdmins: 2 }} me={me} ask={noop} audit={null} />);
    expect(html).toContain("You can&#x27;t ban your own account.");
    expect(html).toMatch(/aria-disabled="true"[^>]*>.*Ban</);
    expect(html).toMatch(/<select[^>]*disabled=""/);
  });
});

describe("team & invites", () => {
  test("members and pending invites with inviter, date and revoke", () => {
    const html = renderToStaticMarkup(<TeamView me={me} members={[root]} invites={[{ email: "new@example.test", role: "admin", invitedByHandle: "root", createdAt: at }]} onRevoke={noop} />);
    for (const s of ["(you)", "new@example.test", "@root", "2026-11-01", "Revoke<span class=\"sr-only\"> invite for new@example.test"]) expect(html).toContain(s);
    expect(renderToStaticMarkup(<TeamView me={me} members={[root]} invites={[]} onRevoke={noop} />)).toContain("No pending invites");
  });
  test("invite form explains each role; create and revoke hit the API", async () => {
    const form = renderToStaticMarkup(<InviteForm onDone={noop} onCancel={noop} />);
    expect(form).toContain('type="email"');
    expect(form).toContain("Everything admins do, plus users, team, logs, system and flags.");
    expect(revokeConfirm({ email: "x@example.test", role: "admin", createdAt: at }, noop).title).toBe("Revoke the invite for x@example.test?");
    const calls = stubFetch(() => Response.json({ how: "invited" }, { status: 201 }));
    expect(await addTeamMember("x@example.test", "admin")).toEqual({ how: "invited" });
    await removeInvite("x@example.test");
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([["POST", "/v1/dev/team"], ["DELETE", "/v1/dev/team/x%40example.test"]]);
  });
});

describe("flags and logs", () => {
  test("risky changes confirm with an audit note; safe ones do not", () => {
    expect(flagRisk("MAINTENANCE", true)).toBeString();
    expect(flagRisk("MAINTENANCE", false)).toBeNull();
    expect(flagConfirm({ key: "GITHUB_LOGIN", on: false, fromEnv: false, isDefault: true }, noop)).toBeNull();
    const c = flagConfirm({ key: "REQUIRE_REVIEW", on: true, fromEnv: false, isDefault: false }, noop)!;
    expect([c.title, c.reasonLabel, c.reason]).toEqual(["Turn require review before bots are listed off?", "Audit note", "optional"]);
  });
  test("setFlag sends the note", async () => {
    const calls = stubFetch(() => Response.json({ key: "MAINTENANCE", on: true, fromEnv: false, isDefault: false }));
    await setFlag("MAINTENANCE", true, "deploy");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ on: true, note: "deploy" });
  });
  test("log time range keeps recent lines, newest first", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    const line = (seq: number, iso: string) => ({ seq, at: iso, level: "info", kind: "console" as const, text: "x" });
    const lines = [line(1, "2026-12-01T10:00:00Z"), line(2, "2026-12-01T11:50:00Z"), line(3, "2026-12-01T11:59:00Z")];
    expect(inRange(lines, "15m", now).map((l) => l.seq)).toEqual([3, 2]);
    expect(inRange(lines, "all", now).map((l) => l.seq)).toEqual([3, 2, 1]);
  });
});
