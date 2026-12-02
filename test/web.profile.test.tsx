import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Me } from "../src/web/lib/account.client.ts";
import { OverviewTab } from "../src/web/pages/profile/overview.tab.tsx";
import { PrivacyTab } from "../src/web/pages/profile/privacy.tab.tsx";
import { PROFILE_TABS, ProfilePage } from "../src/web/pages/profile/profile.page.tsx";
import { BotsTab } from "../src/web/pages/profile/bots.tab.tsx";
import { ProfileHeader } from "../src/web/pages/profile/profile.header.tsx";
import { botStats, botWrites, filterCounts, menuEntries, shownBots } from "../src/web/pages/profile/my.bots.ts";
import type { MyAgent } from "../src/web/lib/account.client.ts";
import { relativeTime } from "../src/web/lib/format.ts";
import { deleteAccount, listMyHires, patchMe } from "../src/web/pages/profile/profile.client.ts";
import { MarketError } from "../src/web/lib/market.client.ts";

const noop = () => {};
const me = (over: Partial<Me> = {}): Me => ({ id: 3, handle: "ada", displayName: "Ada L", role: "user", email: "ada@example.com", avatarUrl: null, showHiresPublic: false, handleLocked: false, ...over });
const ready = (m: Me) => ({ state: "ready", data: m }) as const;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const stub = (res: Response) => {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return res; }) as unknown as typeof fetch;
  return calls;
};

describe("profile page", () => {
  test("shows the five tabs with the current one marked, and a 404 for an unknown tab", () => {
    for (const [path, label] of PROFILE_TABS) {
      const html = renderToStaticMarkup(<ProfilePage me={ready(me())} path={path} />);
      expect(html).toContain(`aria-current="page"`);
      expect(html).toContain(`href="${path}"`);
      expect(html).toContain(label.replace("&", "&amp;"));
    }
    expect(renderToStaticMarkup(<ProfilePage me={ready(me())} path="/profile/nope" />)).toContain("Page not found");
  });
  test("overview: the edit form with private email, labelled inputs, 44 px targets", () => {
    const html = renderToStaticMarkup(<OverviewTab me={me()} onChange={noop} />);
    for (const s of ["ada@example.com", `id="edit-profile"`, "Display name", "Handle", "Private:"]) expect(html).toContain(s);
    expect(html).toContain("min-h-11");
  });
  test("overview: a locked handle is disabled and says why", () => {
    const html = renderToStaticMarkup(<OverviewTab me={me({ handleLocked: true })} onChange={noop} />);
    expect(html).toMatch(/<input[^>]*disabled[^>]*value="ada"/);
    expect(html).toContain("can no longer change");
  });
  test("my bots, hires and tokens tabs start with an accessible loading state", () => {
    expect(renderToStaticMarkup(<ProfilePage me={ready(me())} path="/profile/bots" />)).toContain(`aria-label="Loading bots"`);
    expect(renderToStaticMarkup(<ProfilePage me={ready(me())} path="/profile/hires" />)).toContain(`aria-label="Loading hires"`);
    expect(renderToStaticMarkup(<ProfilePage me={ready(me())} path="/profile/tokens" />)).toContain(`aria-label="Loading tokens"`);
    expect(renderToStaticMarkup(<ProfilePage me={ready(me())} path="/profile/bots" />)).toContain(`href="/build"`);
  });
  test("every tab sits under the header: avatar falls back to a bot face, @handle, role badge, Edit profile", () => {
    const html = renderToStaticMarkup(<ProfilePage me={ready(me({ role: "admin", createdAt: "2026-03-15T00:00:00Z" }))} path="/profile/tokens" />);
    for (const s of ["<svg", "Ada L", "@ada", "Member since March 2026", ">Admin<", `href="/profile#edit-profile"`, "Edit profile"]) expect(html).toContain(s);
  });
  test("privacy: public-hires switch reflects the setting, Connect Google only without Google, delete is behind a button", () => {
    const on = renderToStaticMarkup(<PrivacyTab me={me({ showHiresPublic: true })} onChange={noop} />);
    expect(on).toMatch(/type="checkbox"[^>]*checked/);
    expect(on).not.toContain("Connect Google");
    expect(on).toContain("Sign out everywhere");
    expect(on).toContain("Delete my account");
    expect(on).not.toContain("Type <code");
    expect(renderToStaticMarkup(<PrivacyTab me={me({ email: null })} onChange={noop} />)).toContain(`href="/auth/google/start?link=1"`);
  });
});

describe("profile client", () => {
  test("patchMe sends only the given fields as JSON", async () => {
    const calls = stub(Response.json(me({ handle: "ada2" })));
    expect((await patchMe({ handle: "ada2" }))?.handle).toBe("ada2");
    expect(calls[0]!.url).toBe("/v1/me");
    expect([calls[0]!.init.method, calls[0]!.init.body]).toEqual(["PATCH", JSON.stringify({ handle: "ada2" })]);
  });
  test("hires pass the cursor encoded", async () => {
    const calls = stub(Response.json({ items: [], nextCursor: null }));
    await listMyHires("a b");
    expect(calls[0]!.url).toBe("/v1/me/hires?cursor=a%20b");
  });
  test("deleting the last super admin surfaces the server's clear message", async () => {
    stub(Response.json({ error: { code: "last_super_admin", message: "You are the only super admin: promote someone else before deleting this account" } }, { status: 409 }));
    const e = await deleteAccount().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MarketError);
    expect((e as MarketError).message).toContain("only super admin");
  });
});

describe("my bots", () => {
  const v = (version: string, over = {}) => ({ version, createdAt: "2026-07-01T00:00:00Z", yanked: null, review: null, ...over });
  const bots: MyAgent[] = [
    { id: "ada/live", title: "Live", status: "listed", latestVersion: "1.2.0", downloads: 1500, hires: 4, updatedAt: "2026-07-03T00:00:00Z", rating: { average: 4.5, count: 2 }, icon: { kind: "bot", name: "coder", color: "green" }, versions: [v("1.2.0")] },
    { id: "ada/old", title: "Old", status: "listed", latestVersion: "1.0.0", downloads: 10, hires: 1, archivedAt: "2026-07-04T00:00:00Z", updatedAt: "2026-07-04T00:00:00Z", versions: [v("1.0.0")] },
    { id: "ada/wip", title: "Wip", status: "draft", latestVersion: null, updatedAt: "2026-07-01T00:00:00Z", versions: [] },
    { id: "ada/queued", title: "Queued", status: "review", latestVersion: null, downloads: 0, updatedAt: "2026-07-02T00:00:00Z", versions: [v("0.1.0", { review: "pending" })] },
  ];
  const readyBots = { state: "ready", data: bots } as const;

  test("header renders the stats: published (not archived), total downloads, times hired", () => {
    expect(botStats(bots)).toEqual({ published: 1, downloads: 1510, hires: 5 });
    const html = renderToStaticMarkup(<ProfileHeader me={me()} bots={readyBots} />);
    for (const s of ["Bots published", "Total downloads", "Times hired", ">1<", ">1.5k<", ">5<"]) expect(html).toContain(s);
    expect(renderToStaticMarkup(<ProfileHeader me={me()} bots={{ state: "loading" }} />)).toContain(`aria-label="Loading"`);
  });

  test("filter counts per status tab, rendered on the segmented control", () => {
    expect(filterCounts(bots)).toEqual({ All: 4, Draft: 1, "In review": 1, Published: 1, Archived: 1 });
    const html = renderToStaticMarkup(<BotsTab bots={readyBots} reload={noop} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>All<span[^>]*>4<\/span>/);
    for (const [f, n] of [["Draft", 1], ["In review", 1], ["Published", 1], ["Archived", 1]]) expect(html).toContain(`>${f}<span class="rounded-full bg-background px-1.5 text-xs tabular-nums">${n}</span>`);
  });

  test("filter, search and sort", () => {
    expect(shownBots(bots, "Published", "", "updated").map((b) => b.id)).toEqual(["ada/live"]);
    expect(shownBots(bots, "All", "WIP", "updated").map((b) => b.id)).toEqual(["ada/wip"]);
    expect(shownBots(bots, "All", "", "updated").map((b) => b.id)).toEqual(["ada/old", "ada/live", "ada/queued", "ada/wip"]);
    expect(shownBots(bots, "All", "", "downloads")[0]!.id).toBe("ada/live");
    expect(shownBots(bots, "All", "", "name").map((b) => b.title)).toEqual(["Live", "Old", "Queued", "Wip"]);
  });

  test("rows: table and phone cards with face, @id, coloured status chip, version, downloads, rating, relative updated with exact title, ⋯ menu", () => {
    const html = renderToStaticMarkup(<BotsTab bots={readyBots} reload={noop} />);
    expect(html).toContain("md:table");
    expect(html).toContain("md:hidden");
    for (const s of ["@ada/live", `data-bot="coder"`, "bg-ok-bg text-ok", ">Published<", ">In review<", "v1.2.0", "1.5k", "Rated 4.5 out of 5", `aria-label="Actions for Live"`, `aria-haspopup="menu"`, `dateTime="2026-07-03T00:00:00Z" title=`]) expect(html).toContain(s);
    expect(html).not.toContain("Yank");
    expect(relativeTime("2026-07-01T00:00:00Z", Date.parse("2026-07-04T00:00:00Z"))).toBe("3 days ago");
    expect(relativeTime("2026-07-04T00:00:00Z", Date.parse("2026-07-04T00:00:20Z"))).toBe("just now");
  });

  test("empty, loading and error states", () => {
    expect(renderToStaticMarkup(<BotsTab bots={{ state: "ready", data: [] }} reload={noop} />)).toContain("Build a bot");
    expect(renderToStaticMarkup(<BotsTab bots={{ state: "loading" }} reload={noop} />)).toContain(`aria-label="Loading bots"`);
    const err = renderToStaticMarkup(<BotsTab bots={{ state: "error", error: new Error("boom") }} reload={noop} />);
    expect(err).toContain("boom");
    expect(err).toContain("Try again");
  });

  test("row menu: Edit, Versions, View and Copy only when public, Archive or Unarchive, Delete last and red", () => {
    const labels = (b: MyAgent) => menuEntries(b).map((m) => m.label);
    expect(labels(bots[0]!)).toEqual(["Edit", "Versions", "View in market", "Copy hire command", "Archive", "Delete…"]);
    expect(labels(bots[1]!)).toEqual(["Edit", "Versions", "Unarchive", "Delete…"]);
    expect(labels(bots[2]!)).toEqual(["Edit", "Versions", "Archive", "Delete…"]);
    expect(menuEntries(bots[0]!).find((m) => m.action === "view")?.href).toBe("/market/ada/live");
    expect(menuEntries(bots[0]!).find((m) => m.action === "edit")?.href).toBe("/build/ada/live");
    expect(menuEntries(bots[0]!).at(-1)).toMatchObject({ action: "delete", danger: true });
  });

  test("row menu actions and the panel's Yank call the right endpoints", async () => {
    const calls = stub(new Response(null, { status: 204 }));
    await botWrites.archive(bots[0]!);
    await botWrites.unarchive(bots[1]!);
    await botWrites.delete(bots[0]!, "live");
    await botWrites.yank(bots[0]!, "1.2.0", "leaks secrets");
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "POST /v1/agents/ada/live/archive", "POST /v1/agents/ada/old/unarchive", "DELETE /v1/agents/ada/live", "POST /v1/agents/ada/live/versions/1.2.0/yank",
    ]);
    expect(JSON.parse(calls[2]!.init.body as string)).toEqual({ confirm: "live" });
    expect(JSON.parse(calls[3]!.init.body as string)).toEqual({ reason: "leaks secrets" });
  });
});
