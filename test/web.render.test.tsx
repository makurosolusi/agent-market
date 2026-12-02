import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseAgentDetail, parseAgentList } from "../src/contract/contract.validate.ts";
import { AgentCard } from "../src/web/components/agent.card.tsx";
import { AgentDetailView } from "../src/web/components/agent.detail.view.tsx";
import { addMarketCommand, hireCommand } from "../src/web/components/hire.panel.tsx";
import { EmptyState, ErrorState } from "../src/web/components/state.views.tsx";
import { compactCount } from "../src/web/lib/format.ts";
import { overallRisk, toolRisk } from "../src/web/lib/tool.risk.ts";
import { agentHref, legacyPath, loginHref, pathHref } from "../src/web/lib/path.route.ts";
import { afterLogin, canOpen, homeFor, needFor, RequireRole } from "../src/web/components/require.role.tsx";
import { menuItems } from "../src/web/components/account.menu.tsx";
import { SiteShell } from "../src/web/components/site.shell.tsx";
import { FALLBACK_CATEGORIES, CategoryChips } from "../src/web/pages/market.page.tsx";
import { Page } from "../src/web/app.tsx";
import { MarketError, getAgent, listAgents } from "../src/web/lib/market.client.ts";

const read = (p: string) => Bun.file(`${import.meta.dir}/../fixtures/api/${p}`).json();
const list = parseAgentList(await read("v1/agents.json"));
const detail = parseAgentDetail(await read("v1/agents/acme/code-reviewer.json"));
const MARKET = "https://market.example";

describe("AgentCard", () => {
  test("shows name, author, purpose, category, downloads, rating and links to the detail route", () => {
    const a = list.items.find((x) => x.id === "acme/code-reviewer")!;
    const html = renderToStaticMarkup(<AgentCard agent={a} />);
    expect(html).toContain("Code Reviewer");
    expect(html).toContain("by acme");
    expect(html).toContain("verified");
    expect(html).toContain(a.summary);
    expect(html).toContain(">review<");
    expect(html).toContain("420");
    expect(html).toContain("4.5");
    expect(html).toContain('href="/market/acme/code-reviewer"');
    expect(html).toContain("Low risk");
  });

  test("an agent without ratings says so and does not print NaN", () => {
    const a = { ...list.items[0]!, rating: { average: null, count: 0 } };
    const html = renderToStaticMarkup(<AgentCard agent={a} />);
    expect(html).toContain("No ratings yet");
    expect(html).not.toContain("NaN");
  });

  test("every fixture agent renders with an accessible icon", () => {
    for (const a of list.items) expect(renderToStaticMarkup(<AgentCard agent={a} />)).toContain(`${a.title} icon`);
  });
});

describe("AgentCard tap target", () => {
  test("the title link is 44px tall and its overlay covers the whole card", async () => {
    const card = renderToStaticMarkup(<AgentCard agent={parseAgentList(await read("v1/agents.json")).items[0]!} />);
    expect(card).toContain("min-h-11");
    expect(card).toContain("after:absolute after:inset-0");
  });
});

describe("AgentDetailView", () => {
  const extras = {
    reviews: [{ id: "r1", author: { handle: "bob" }, rating: 5, body: "<b>great</b>", createdAt: "2026-07-02T00:00:00Z" }],
    comments: [],
    hirers: [{ handle: "carol" }],
  };
  const html = renderToStaticMarkup(<AgentDetailView agent={detail} extras={extras} marketUrl={MARKET} />);

  test("shows header facts, version history and tools as risk badges", () => {
    expect(html).toContain("Code Reviewer");
    expect(html).toContain("Created 2026-07-01");
    expect(html).toContain("v1.0.0");
    expect(html).toContain("First release.");
    expect(html).toContain("Reads files");
    expect(html).toContain("Low risk");
  });

  test("shows the add-market and hire commands (each copyable) and no stale syntax", () => {
    expect(hireCommand(detail.id)).toBe("claude-manager market hire acme/code-reviewer");
    expect(addMarketCommand(MARKET)).toBe(`claude-manager market add ${MARKET}`);
    expect(html).toContain("claude-manager market hire acme/code-reviewer");
    expect(html).toContain(`claude-manager market add ${MARKET}`);
    expect(html).not.toContain("market:acme");
    expect(html).toContain("Copy add-market command");
    expect(html).toContain("Copy hire command");
  });

  test("the one-column track can shrink below its content so the page does not overflow at 390px", () => {
    expect(html).toContain("grid-cols-[minmax(0,1fr)]");
    expect(html).toContain('<aside class="min-w-0');
  });

  test("review text is escaped, empty comments and public hirers render", () => {
    expect(html).toContain("&lt;b&gt;great&lt;/b&gt;");
    expect(html).not.toContain("<b>great</b>");
    expect(html).toContain("No comments yet.");
    expect(html).toContain("carol");
  });

  test("hides the hirers panel when nobody opted in, and shows a yanked version's reason", () => {
    const yanked = { ...detail, versions: [{ ...detail.versions[0]!, yanked: { at: "2026-08-01T00:00:00Z", reason: "leaks secrets" } }] };
    const h = renderToStaticMarkup(<AgentDetailView agent={yanked} extras={{ ...extras, hirers: [] }} marketUrl={MARKET} />);
    expect(h).not.toContain("Hired by");
    expect(h).toContain("leaks secrets");
  });
});

describe("states", () => {
  test("error state is an alert with a retry button; empty state shows its hint", () => {
    expect(renderToStaticMarkup(<ErrorState message="boom" onRetry={() => {}} />)).toMatch(/role="alert"[\s\S]*boom[\s\S]*Try again/);
    expect(renderToStaticMarkup(<EmptyState title="No agents found" hint="Try again." />)).toContain("No agents found");
  });
});

describe("lib", () => {
  test("tool risk: Bash high, Write medium, Read low, MCP medium; overall is the maximum", () => {
    expect(toolRisk("Bash").level).toBe("high");
    expect(toolRisk("Write").level).toBe("medium");
    expect(toolRisk("Read").level).toBe("low");
    expect(toolRisk("mcp__x__y").level).toBe("medium");
    expect(overallRisk(["Read", "Bash"])).toBe("high");
    expect(overallRisk([])).toBe("low");
  });

  test("compactCount and path links", () => {
    expect([compactCount(999), compactCount(1234), compactCount(12_500), compactCount(2_000_000)]).toEqual(["999", "1.2k", "13k", "2M"]);
    expect(pathHref("/market", { q: "a b", category: "" })).toBe("/market?q=a+b");
    expect(agentHref("acme/x")).toBe("/market/acme/x");
    expect(loginHref("/profile?tab=1")).toBe("/login?next=%2Fprofile%3Ftab%3D1");
  });
});

describe("market client", () => {
  const realFetch = globalThis.fetch;
  const stub = (res: () => Response) => { globalThis.fetch = (async () => res()) as unknown as typeof fetch; };

  test("listAgents parses a contract page and sends the filters", async () => {
    let url = "";
    globalThis.fetch = (async (u: string) => { url = u; return Response.json(await read("v1/agents.json")); }) as unknown as typeof fetch;
    const r = await listAgents({ q: "review", category: "", sort: "downloads" });
    globalThis.fetch = realFetch;
    expect(url).toBe("/v1/agents?q=review&sort=downloads");
    expect(r.items.length).toBe(list.items.length);
  });

  test("a 404 ErrorResponse becomes a MarketError with its code and status", async () => {
    stub(() => Response.json({ error: { code: "not_found", message: "No such agent" } }, { status: 404 }));
    const e = await getAgent("acme/missing").catch((x) => x);
    globalThis.fetch = realFetch;
    expect(e).toBeInstanceOf(MarketError);
    expect([e.status, e.code, e.message]).toEqual([404, "not_found", "No such agent"]);
  });

  test("a network failure reads as status 0 with the path in the message", async () => {
    globalThis.fetch = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const e = await listAgents({}).catch((x) => x);
    globalThis.fetch = realFetch;
    expect(e.status).toBe(0);
    expect(e.message).toContain("/v1/agents");
    expect(e.message).toContain("offline");
  });
});

describe("real-path routing", () => {
  test("legacy hash links are rewritten to real paths", () => {
    expect(legacyPath("#/agents/acme/code-reviewer")).toBe("/market/acme/code-reviewer");
    expect(legacyPath("#/my-agents")).toBe("/profile/bots");
    expect(legacyPath("#/settings")).toBe("/admin/settings");
    expect(legacyPath("#/?q=review&category=docs")).toBe("/market?q=review&category=docs");
    expect(legacyPath("#/bots")).toBe("/bots");
    expect(legacyPath("#/builder")).toBe("/build");
    expect(legacyPath("#privacy")).toBeNull();
    expect(legacyPath("")).toBeNull();
  });

  const user = { role: "user" as const };
  const admin = { role: "admin" as const };
  const sup = { role: "super_admin" } as unknown as { role: "admin" }; // test-only: Me's role type gains super_admin with T1

  test("canOpen follows the access table (PLAN §1)", () => {
    const rows: [string, boolean[]][] = [
      // path, [anonymous, user, admin, super_admin]
      ["/", [true, true, true, true]],
      ["/market/acme/x", [true, true, true, true]],
      ["/build", [false, true, true, true]],
      ["/profile/bots", [false, true, true, true]],
      ["/admin/settings", [false, false, true, true]],
      ["/dev/users", [false, false, false, true]],
      ["/developer", [true, true, true, true]],
    ];
    for (const [path, want] of rows) expect([null, user, admin, sup].map((w) => canOpen(w, path))).toEqual(want);
    expect(needFor("/administrator")).toBeNull();
  });

  test("post-login redirect: allowed same-origin next wins, otherwise the role's home", () => {
    expect([homeFor(user), homeFor(admin), homeFor(sup)]).toEqual(["/market", "/admin", "/admin"]);
    expect(afterLogin(user, "/build?x=1")).toBe("/build?x=1");
    expect(afterLogin(user, "/admin")).toBe("/market");
    expect(afterLogin(admin, null)).toBe("/admin");
    for (const bad of ["//evil.example/x", "/\\evil.example", "https://evil.example", "/login?next=/x", "javascript:alert(1)"]) expect(afterLogin(user, bad)).toBe("/market");
  });

  test("account menu items per role", () => {
    const labels = (w: { role: "user" | "admin" }) => menuItems(w).map((m) => m.label);
    expect(labels(user)).toEqual(["Profile", "My bots"]);
    expect(labels(admin)).toEqual(["Profile", "My bots", "Admin"]);
    expect(labels(sup)).toEqual(["Profile", "My bots", "Admin", "Dev"]);
  });

  const route = (path: string, qs = "") => ({ path, params: new URLSearchParams(qs) });
  const me = (data: { id: number; handle: string; displayName: string; role: "user" | "admin" } | null) => ({ state: "ready" as const, data });

  test("shell: Sign in carries the current page as next when signed out; the avatar menu button when signed in", () => {
    const out = renderToStaticMarkup(<SiteShell route={route("/market", "q=x")} me={null}>body</SiteShell>);
    expect(out).toContain('href="/login?next=%2Fmarket%3Fq%3Dx"');
    expect(out).toContain('role="search"');
    expect(out).toContain('aria-current="page"');
    const signed = renderToStaticMarkup(<SiteShell route={route("/")} me={{ id: 7, handle: "dana", displayName: "Dana", role: "user" }}>body</SiteShell>);
    expect(signed).toContain('aria-label="Account menu for Dana"');
    expect(signed).toContain('aria-haspopup="menu"');
    expect(signed).not.toContain(">Sign in<");
    expect(signed).not.toContain('role="search"');
  });

  test("guard: loading and anonymous show a skeleton, too low a role a 403 page, enough the page", () => {
    const g = (m: Parameters<typeof RequireRole>[0]["me"], need: "user" | "admin" | "super_admin") => renderToStaticMarkup(<RequireRole me={m} need={need}><p>secret</p></RequireRole>);
    expect(g({ state: "loading" }, "user")).toContain('role="status"');
    expect(g(me(null), "user")).not.toContain("secret");
    expect(g(me({ id: 1, handle: "u", displayName: "u", role: "user" }), "admin")).toContain("403");
    expect(g(me({ id: 1, handle: "a", displayName: "a", role: "admin" }), "super_admin")).toContain("403");
    expect(g(me({ id: 1, handle: "a", displayName: "a", role: "admin" }), "admin")).toContain("secret");
  });

  test("pages by path: landing, market chips with bot faces, 404, guarded unknown /dev path", () => {
    const page = (path: string, m = me(null)) => renderToStaticMarkup(<Page route={route(path)} me={m} />);
    expect(page("/")).toContain("Hire ready-made Claude Code agents");
    expect(page("/")).toContain("Browse the market");
    expect(page("/", me({ id: 1, handle: "u", displayName: "u", role: "user" }))).toContain("Open market");
    const market = page("/market");
    for (const c of FALLBACK_CATEGORIES) expect(market).toContain(`href="/market?category=${c.slug}"`);
    expect(market).toContain("Featured");
    expect(market).toContain("Top downloads");
    expect(page("/nope")).toContain("Page not found");
    expect(page("/dev/users", me({ id: 1, handle: "u", displayName: "u", role: "user" }))).toContain("403");
    expect(renderToStaticMarkup(<CategoryChips categories={FALLBACK_CATEGORIES} active="docs" />)).toMatch(/aria-current="page"[^>]*>.*Docs/);
  });
});
