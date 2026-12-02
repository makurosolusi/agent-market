import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BOT_ICON_IDS, ICON_COLORS } from "../src/contract/contract.types.ts";
import { parseIcon } from "../src/contract/contract.validate.ts";
import { iconOf } from "../src/api/agents.map.ts";
import { botRef, storedIcon } from "../src/icons/icon.curated.ts";
import { normaliseDraft } from "../src/builder/builder.service.ts";
import { BOT_COLORS, BOT_IDS, BotGrid } from "../src/web/bots/index.ts";
import { AgentIcon } from "../src/web/components/agent.icon.tsx";
import { IconPicker } from "../src/web/components/icon.picker.tsx";
import { SiteShell } from "../src/web/components/site.shell.tsx";
import { FacesPage } from "../src/web/pages/faces.page.tsx";
import { movedPath } from "../src/web/lib/path.route.ts";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("bot icons in the contract", () => {
  test("BOT_ICON_IDS is the synced bot kit's BOT_IDS, and the palette is ICON_COLORS", () => {
    expect([...BOT_ICON_IDS]).toEqual([...BOT_IDS]);
    expect([...BOT_COLORS]).toEqual([...ICON_COLORS]);
  });

  test("parseIcon accepts a known bot and colour, refuses anything else", () => {
    expect(parseIcon({ kind: "bot", name: "imp", color: "red", extra: 1 }, "icon")).toEqual({ kind: "bot", name: "imp", color: "red" });
    expect(() => parseIcon({ kind: "bot", name: "nope", color: "red" }, "icon")).toThrow("icon.name");
    expect(() => parseIcon({ kind: "bot", name: "imp", color: "magenta" }, "icon")).toThrow("icon.color");
  });

  test("storage round-trip: a bot icon is stored as curated 'bot:<id>:<colour>' and read back as kind bot; legacy refs keep working", () => {
    const stored = storedIcon({ kind: "bot", name: "chef", color: "teal" });
    expect(stored).toEqual({ iconKind: "curated", iconRef: "bot:chef:teal" });
    expect(iconOf(stored)).toEqual({ kind: "bot", name: "chef", color: "teal" });
    expect(iconOf({ iconKind: "curated", iconRef: "bug:red" })).toEqual({ kind: "curated", name: "bug", color: "red" });
    expect(iconOf({ iconKind: "curated", iconRef: "bot:nope:red" })).toEqual({ kind: "curated", name: "bot", color: "slate" });
    expect(botRef("chef", "teal")).toBe("chef:teal");
    expect(botRef("bug", "teal")).toBeNull();
  });

  test("an AI draft gets a bot icon; an unknown or lucide name falls back to the default bot", () => {
    const base = { name: "x", description: "d", prompt: "STATUS:", tools: [], category: "review", tags: [] };
    expect(normaliseDraft({ ...base, icon: { name: "wizard", color: "violet" } }).iconRef).toBe("wizard:violet");
    expect(normaliseDraft({ ...base, icon: { name: "shield", color: "teal" } }).iconRef).toBe("coder:green");
  });
});

describe("web", () => {
  test("AgentIcon renders a bot face with an accessible name; legacy lucide and PNG still render", () => {
    const bot = html(<AgentIcon icon={{ kind: "bot", name: "imp", color: "red" }} title="Imp agent" />);
    expect(bot).toContain('data-bot="imp"');
    expect(bot).toContain("var(--bot-red)");
    expect(bot).toContain('aria-label="Imp agent icon"');
    expect(html(<AgentIcon icon={{ kind: "curated", name: "bug", color: "red" }} title="Old" />)).toContain('aria-label="Old icon"');
    expect(html(<AgentIcon icon={{ kind: "curated", name: "unknown-glyph", color: "red" }} title="Old" />)).toContain('data-bot="default"');
    expect(html(<AgentIcon icon={{ kind: "png", sha256: "a".repeat(64) }} title="Png" />)).toContain("/assets/icons/");
  });

  test("the builder icon picker offers the 30 bots, 12 colours, PNG upload and a See all faces link", () => {
    const out = html(<IconPicker value={{ kind: "bot", name: "coder", color: "green" }} onChange={() => {}} />);
    expect(out.match(/name="icon-bot"/g)).toHaveLength(30);
    expect(out.match(/name="icon-color"/g)).toHaveLength(12);
    expect(out).toContain('type="file"');
    expect(out).toContain('href="/faces"');
    expect(out).toContain("See all faces");
  });

  test("Bot faces page renders all 30; a colour switch paints every face; only the footer links to it", () => {
    const page = html(<FacesPage />);
    expect(page).toContain(">Bot faces</h1>");
    expect(page.match(/data-bot="/g)).toHaveLength(30);
    const pink = html(<BotGrid color="pink" size={40} theme="light" onPick={() => {}} />);
    expect(pink.match(/<rect x="10" y="16" width="44" height="38" rx="\d+" fill="var\(--bot-pink\)"/g)).toHaveLength(30);
    const shell = html(<SiteShell route={{ path: "/", params: new URLSearchParams() }} me={null}>x</SiteShell>);
    const header = shell.slice(shell.indexOf("<header"), shell.indexOf("</header>"));
    const footer = shell.slice(shell.indexOf("<footer"));
    expect(header).not.toContain("/bots");
    expect(header).not.toContain("/faces");
    expect([...header.matchAll(/aria-label="Main"[^>]*>(.*?)<\/nav>/g)].map((m) => [...m[1]!.matchAll(/>([^<]+)<\/a>/g)].map((x) => x[1]))).toEqual([["Market", "Divisions", "Build"]]);
    expect(footer).toContain('href="/faces"');
    expect(footer).toContain(">Bot faces<");
  });

  test("/bots moved to /faces; other paths did not move", () => {
    expect(movedPath("/bots")).toBe("/faces");
    expect(movedPath("/faces")).toBeNull();
    expect(movedPath("/profile/bots")).toBeNull();
  });
});
