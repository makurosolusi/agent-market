import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PackSummary } from "../src/contract/contract.pack.ts";
import { parsePackList } from "../src/contract/contract.pack.validate.ts";
import { AgentPackList } from "../src/web/components/agent.packs.tsx";
import { PackRoster } from "../src/web/components/pack.roster.tsx";
import { SaveBar } from "../src/web/components/pack.save.bar.tsx";
import { ModerationBar, OwnerBar } from "../src/web/components/pack.status.tsx";
import { BuildTabs, CatalogTabs } from "../src/web/components/section.tabs.tsx";
import { listAgentPacks, getPackView, moderatePack } from "../src/web/lib/packs.client.ts";
import { autoChangelog, changeLines, diffRoster } from "../src/web/lib/packs.diff.ts";
import { replaceMember, reorderMember, type DraftMember } from "../src/web/lib/packs.form.ts";
import { listBlockedReason, statusView } from "../src/web/lib/packs.status.ts";
import { listBlocked, packChipLabel, packCounts, shownPacks } from "../src/web/pages/profile/my.packs.ts";
import type { MyPack } from "../src/web/lib/packs.client.ts";

// test-only fixtures
const m = (i: number, over: Partial<DraftMember> = {}): DraftMember => ({ id: `acme/bot-${i}`, title: `Bot ${i}`, author: "acme", version: "1.0.0", versions: ["1.0.0"], ...over });
const fixture = async () => parsePackList(JSON.parse(await Bun.file(`${import.meta.dir}/../fixtures/api/v1/packs.json`).text())).items[0]!;
const mine = (p: PackSummary, over: Partial<MyPack> = {}): MyPack => ({ ...p, status: "listed", statusBy: "author", ...over });

describe("roster diff", () => {
  test("added, removed, repinned and reordered are told apart; a replacement is one removal plus one addition", () => {
    const before = [m(1), m(2), m(3)];
    const after = [m(3), m(1, { version: "1.1.0" }), m(4)];
    const d = diffRoster(before, after);
    expect(d.added.map((x) => x.id)).toEqual(["acme/bot-4"]);
    expect(d.removed.map((x) => x.id)).toEqual(["acme/bot-2"]);
    expect(d.repinned.map((r) => [r.member.id, r.from])).toEqual([["acme/bot-1", "1.0.0"]]);
    expect(d.reordered).toBe(true);
    expect(changeLines(d)).toEqual(["Added Bot 4", "Removed Bot 2", "Bot 1: v1.0.0 to v1.1.0", "Changed the order"]);
    expect(autoChangelog(d)).toBe("Added Bot 4. Removed Bot 2. Bot 1: v1.0.0 to v1.1.0. Changed the order");
  });
  test("no change is no lines, and adding or removing alone does not count as reordering", () => {
    expect(changeLines(diffRoster([m(1), m(2)], [m(1), m(2)]))).toEqual([]);
    expect(diffRoster([m(1), m(2)], [m(1), m(2), m(3)]).reordered).toBe(false);
    expect(diffRoster([m(1), m(2), m(3)], [m(1), m(3)]).reordered).toBe(false);
  });
});

describe("roster edits", () => {
  test("replace keeps the position and refuses a bot already in the roster", () => {
    const r = replaceMember([m(1), m(2), m(3)], "acme/bot-2", m(9));
    expect(r.members.map((x) => x.id)).toEqual(["acme/bot-1", "acme/bot-9", "acme/bot-3"]);
    expect(replaceMember([m(1), m(2)], "acme/bot-2", m(1)).error).toContain("already in the roster");
  });
  test("drag reorder moves one entry and ignores out-of-range or no-op moves", () => {
    expect(reorderMember(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorderMember(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    const same = ["a", "b"];
    expect(reorderMember(same, 1, 1)).toBe(same);
    expect(reorderMember(same, 0, 5)).toBe(same);
  });
  test("the roster flags archived and withdrawn members with a reason and a Replace action; healthy members get none", () => {
    const html = renderToStaticMarkup(<PackRoster members={[m(1), m(2, { status: "withdrawn", tools: ["Bash"] }), m(3, { status: "archived" })]} onChange={() => {}} onReplace={() => {}} />);
    expect(html).toContain("Withdrawn");
    expect(html).toContain("Archived");
    expect(html).toContain("The division cannot be hired until a new version replaces it");
    expect(html).toContain("Replace Bot 2");
    expect(html).toContain("Replace Bot 3");
    expect(html).not.toContain("Replace Bot 1");
    expect(html).toContain("High risk");
    expect(html).toContain('draggable="true"');
  });
});

describe("status clarity", () => {
  test("listed, unlisted by you, unlisted by an admin and removed each read differently to the author", () => {
    expect(statusView({ status: "listed", by: "author" }, true).label).toBe("Listed");
    expect(statusView({ status: "unlisted", by: "author" }, true).label).toBe("Unlisted by you");
    const admin = statusView({ status: "unlisted", by: "admin" }, true);
    expect(admin.label).toBe("Unlisted by an admin");
    expect(admin.explain).toContain("Only an admin can list it again");
    expect(statusView({ status: "unlisted", by: "author" }, false).label).toBe("Unlisted by its author");
    expect(statusView({ status: "removed", by: "admin" }, false).tone).toBe("danger");
  });
  test("an admin's unlisting blocks the author's List, with the reason; the author's own unlisting does not", () => {
    expect(listBlockedReason({ status: "unlisted", by: "admin" })).toContain("only an admin");
    expect(listBlockedReason({ status: "unlisted", by: "author" })).toBeNull();
    expect(listBlockedReason({ status: "listed", by: "admin" })).toBeNull();
    const html = renderToStaticMarkup(<OwnerBar id="acme/team" moderation={{ status: "unlisted", by: "admin" }} managing={false} onManage={() => {}} onChanged={() => {}} />);
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-describedby="list-blocked"/);
    expect(html).toContain("Manage members");
    expect(html).toContain("Unlisted by an admin");
    const own = renderToStaticMarkup(<OwnerBar id="acme/team" moderation={{ status: "unlisted", by: "author" }} managing={false} onManage={() => {}} onChanged={() => {}} />);
    expect(own).not.toContain("list-blocked");
  });
  test("an admin gets Unlist and Remove on a listed pack, Relist and Remove on an unlisted one, only Relist on a removed one", () => {
    const bar = (status: "listed" | "unlisted" | "removed") => renderToStaticMarkup(<ModerationBar id="a/b" name="Team" moderation={{ status, by: "author" }} onChanged={() => {}} />);
    expect(bar("listed")).toMatch(/Unlist<[\s\S]*Remove</);
    expect(bar("listed")).not.toContain("Relist");
    expect(bar("unlisted")).toMatch(/Relist<[\s\S]*Remove</);
    expect(bar("removed")).toContain("Relist");
    expect(bar("removed")).not.toMatch(/>Remove</);
  });
  test("My divisions: filters, counts, search and sort; an admin-unlisted pack says so and cannot be listed", async () => {
    const p = await fixture();
    const list = [mine(p, { id: "acme/a", name: "Alpha", downloads: 1 }), mine(p, { id: "acme/b", name: "Beta", downloads: 9, status: "unlisted", statusBy: "admin" }), mine(p, { id: "acme/c", name: "Gamma", downloads: 0, status: "withdrawn" })];
    expect(packCounts(list)).toEqual({ All: 3, Published: 1, Unlisted: 1, Withdrawn: 1 });
    expect(shownPacks(list, "Unlisted", "", "name").map((x) => x.name)).toEqual(["Beta"]);
    expect(shownPacks(list, "All", "gam", "name").map((x) => x.name)).toEqual(["Gamma"]);
    expect(shownPacks(list, "All", "", "downloads")[0]!.name).toBe("Beta");
    expect(packChipLabel(list[1]!)).toBe("Unlisted by admin");
    expect(listBlocked(list[1]!)).toContain("only an admin");
    expect(listBlocked(list[0]!)).toBeNull();
  });
});

describe("one product", () => {
  test("Bots and Divisions are two equal tabs; New bot and New division are two equal build options", () => {
    const c = renderToStaticMarkup(<CatalogTabs active="/divisions" />);
    expect(c).toMatch(/href="\/market"[^>]*>[\s\S]*Bots/);
    expect(c).toMatch(/aria-current="page"[^>]*class="[^"]*"[^>]*>[\s\S]*Divisions|href="\/divisions"[^>]*aria-current="page"/);
    expect(c).not.toMatch(/href="\/market"[^>]*aria-current/);
    const b = renderToStaticMarkup(<BuildTabs active="/build" />);
    expect(b).toContain("New bot");
    expect(b).toContain('href="/build/division"');
    expect(b).toMatch(/href="\/build"[^>]*aria-current="page"/);
  });
  test("a bot's divisions list links each division and counts its bots", async () => {
    const p = await fixture();
    const html = renderToStaticMarkup(<AgentPackList packs={[p]} />);
    expect(html).toContain(`href="/divisions/${p.id}"`);
    expect(html).toContain(`${p.members} ${p.members === 1 ? "bot" : "bots"}`);
  });
  test("save bar: counts the changes, disables Save with none, and keeps the release number inside the folded details", () => {
    const bar = (lines: string[]) => renderToStaticMarkup(<SaveBar lines={lines} version="1.0.1" onVersion={() => {}} versionError={null} problem={null} busy={false} onSave={() => {}} onDiscard={() => {}} />);
    expect(bar([])).toMatch(/<button[^>]*\sdisabled=""[^>]*>[^<]*<svg[\s\S]*?Save changes/);
    const two = bar(["Added Bot 4", "Removed Bot 2"]);
    expect(two.replace(/<[^>]+>/g, "")).toContain("2 unsaved changes");
    expect(two).toContain("Added Bot 4");
    expect(two).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>[^<]*<svg[\s\S]*?Save changes/);
    expect(two).toMatch(/<details[\s\S]*value="1\.0\.1"/);
  });
});

describe("read and moderate through the API", () => {
  const real = globalThis.fetch;
  const seen: { method: string; path: string; body: unknown }[] = [];
  afterEach(() => { globalThis.fetch = real; seen.length = 0; });
  const stub = (res: () => Response) => { globalThis.fetch = (async (path: string, init: RequestInit) => { seen.push({ method: init.method!, path, body: init.body && JSON.parse(String(init.body)) }); return res(); }) as typeof fetch; };

  test("a bot's divisions come from /v1/agents/{id}/packs, with the cursor", async () => {
    const p = await fixture();
    stub(() => Response.json({ items: [p], nextCursor: null }));
    expect((await listAgentPacks("acme/bot", "abc")).items).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "GET", path: "/v1/agents/acme/bot/packs?cursor=abc" });
  });
  test("the pack view carries the moderation state only when the API sent it", async () => {
    const p = await fixture();
    const body = { ...p, rules: "", memberList: [{ id: "a/b", version: "1.0.0", title: "B", author: "a", icon: { kind: "curated", name: "bot", color: "slate" }, tools: [], rating: { average: null, count: 0 }, status: "ok" }], versions: [] };
    stub(() => Response.json({ ...body, moderation: { status: "unlisted", by: "admin" } }));
    expect((await getPackView("a/b")).moderation).toEqual({ status: "unlisted", by: "admin" });
    stub(() => Response.json(body));
    expect((await getPackView("a/b")).moderation).toBeNull();
  });
  test("moderating PATCHes the status with the reason", async () => {
    stub(() => new Response(null, { status: 204 }));
    await moderatePack("acme/team", "unlisted", "off topic");
    expect(seen).toEqual([{ method: "PATCH", path: "/v1/packs/acme/team", body: { status: "unlisted", reason: "off topic" } }]);
  });
});
