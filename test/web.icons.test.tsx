import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BOT_ACTION_ICON, Icons, NAV_ICON, PROFILE_TAB_ICON, RISK_ICON, STAFF_NAV_ICON, STATUS_ICON, STEP_ICON } from "../src/web/lib/icons.ts";
import { BOT_FILTERS, menuEntries } from "../src/web/pages/profile/my.bots.ts";
import { STEPS } from "../src/web/lib/builder.form.ts";
import { ADMIN_NAV } from "../src/web/pages/admin/admin.page.tsx";
import { DEV_NAV } from "../src/web/pages/dev/dev.page.tsx";
import { RiskBadge } from "../src/web/components/risk.badge.tsx";
import { EmptyState, ErrorState } from "../src/web/components/state.views.tsx";
import { SiteShell } from "../src/web/components/site.shell.tsx";
import { BotRowMenu } from "../src/web/pages/profile/bot.row.menu.tsx";
import { HirePanel } from "../src/web/components/hire.panel.tsx";
import type { MyAgent } from "../src/web/lib/account.client.ts";

const svgs = (html: string) => html.match(/<svg[^>]*>/g) ?? [];
const bot = { id: "ada/live", title: "Live", status: "listed", archivedAt: null, latestVersion: "1.0.0", versions: [] } as unknown as MyAgent;

describe("icons module", () => {
  test("every concept the UI uses is a component", () => {
    for (const k of ["market", "build", "profile", "admin", "dev", "faces", "edit", "archive", "unarchive", "delete", "view", "copy", "share", "download", "publish", "save", "retry", "signIn", "signOut", "settings", "published", "draft", "review", "banned", "error", "warning", "info", "sortNone", "sortAsc", "sortDesc"] as const) {
      expect(Icons[k]).toBeDefined();
    }
  });
  test("maps cover the labels, steps, tabs, actions and sections they are indexed by", () => {
    for (const f of BOT_FILTERS.filter((x) => x !== "All")) expect(STATUS_ICON[f]).toBeDefined();
    for (const s of STEPS) expect(STEP_ICON[s]).toBeDefined();
    for (const a of menuEntries(bot)) expect(BOT_ACTION_ICON[a.action]).toBeDefined();
    for (const l of ["low", "medium", "high"] as const) expect(RISK_ICON[l]).toBeDefined();
    for (const p of ["/market", "/build", "/faces", "/about", "/about#privacy"]) expect(NAV_ICON[p]).toBeDefined();
    for (const p of ["/profile", "/profile/bots", "/profile/hires", "/profile/tokens", "/profile/privacy"]) expect(PROFILE_TAB_ICON[p]).toBeDefined();
    for (const i of [...ADMIN_NAV, ...DEV_NAV]) expect(STAFF_NAV_ICON[i.href]).toBeDefined();
  });
});

describe("icons in the UI", () => {
  test("decorative icons are aria-hidden", () => {
    const html = [
      renderToStaticMarkup(<RiskBadge tool="Bash" />),
      renderToStaticMarkup(<EmptyState title="t" hint="h" />),
      renderToStaticMarkup(<ErrorState message="m" onRetry={() => {}} />),
      renderToStaticMarkup(<HirePanel id="a/b" marketUrl="https://m.example" />),
      renderToStaticMarkup(<SiteShell route={{ path: "/market", params: new URLSearchParams() }} me={null}>x</SiteShell>),
    ];
    for (const h of html) { const s = svgs(h); expect(s.length).toBeGreaterThan(0); for (const t of s) expect(t).toContain('aria-hidden="true"'); }
  });
  test("icon-only buttons carry an aria-label and a tooltip", () => {
    const menu = renderToStaticMarkup(<BotRowMenu bot={bot} onAction={() => {}} />);
    expect(menu).toContain('aria-label="Actions for Live"');
    expect(menu).toContain('title="Actions"');
    const hire = renderToStaticMarkup(<HirePanel id="a/b" marketUrl="https://m.example" />);
    expect(hire).toMatch(/aria-label="Copy hire command" title="Copy hire command"/);
  });
  test("header nav shows an icon with each label", () => {
    const html = renderToStaticMarkup(<SiteShell route={{ path: "/market", params: new URLSearchParams() }} me={null}>x</SiteShell>);
    expect(html).toMatch(/<svg[^>]*>.*?<\/svg>Market/);
    expect(html).toMatch(/<svg[^>]*>.*?<\/svg>Build/);
  });
});
