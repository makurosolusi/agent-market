import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Me } from "../src/web/lib/account.client.ts";
import { OverviewTab } from "../src/web/pages/profile/overview.tab.tsx";
import { PrivacyTab } from "../src/web/pages/profile/privacy.tab.tsx";
import { PROFILE_TABS, ProfilePage } from "../src/web/pages/profile/profile.page.tsx";
import { MyAgentsView } from "../src/web/components/my.agents.view.tsx";
import { archiveBot, deleteBot, unarchiveBot, deleteAccount, listMyHires, patchMe } from "../src/web/pages/profile/profile.client.ts";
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
  test("overview: private email, labelled inputs, 44 px targets, the avatar falls back to a bot face", () => {
    const html = renderToStaticMarkup(<OverviewTab me={me()} onChange={noop} />);
    for (const s of ["ada@example.com", "@ada", "Display name", "Handle", "Private:", "<svg"]) expect(html).toContain(s);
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

describe("my bots list", () => {
  const bots = [
    { id: "ada/live", title: "Live", status: "listed", latestVersion: "1.2.0", downloads: 7, updatedAt: "2026-07-03T00:00:00Z", versions: [] },
    { id: "ada/old", title: "Old", status: "listed", latestVersion: "1.0.0", archivedAt: "2026-07-04T00:00:00Z", versions: [] },
    { id: "ada/wip", title: "Wip", status: "draft", latestVersion: null, versions: [] },
  ];
  test("each row has a status chip, version, downloads and the right actions", () => {
    const html = renderToStaticMarkup(<MyAgentsView agents={bots} onYank={noop} />);
    for (const s of ["Published", "Archived", "Draft", "v1.2.0", "7 downloads", "updated 2026-07-03", `href="/build/ada/live"`, `href="/market/ada/old"`]) expect(html).toContain(s);
    expect(html).toContain(">Archive<");
    expect(html).toContain(">Unarchive<");
    expect(html).toContain(">Delete<");
    for (const f of ["All", "Draft", "In review", "Published", "Archived"]) expect(html).toContain(`>${f}</button>`);
    expect(html).not.toContain("Type <code");
  });
  test("empty state offers Build a bot; archive and delete call the API with the typed slug", async () => {
    expect(renderToStaticMarkup(<MyAgentsView agents={[]} onYank={noop} />)).toContain("Build a bot");
    const calls = stub(new Response(null, { status: 204 }));
    await archiveBot("ada/live");
    await unarchiveBot("ada/live");
    await deleteBot("ada/live", "live");
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual(["POST /v1/agents/ada/live/archive", "POST /v1/agents/ada/live/unarchive", "DELETE /v1/agents/ada/live"]);
    expect(JSON.parse(calls[2]!.init.body as string)).toEqual({ confirm: "live" });
  });
});
