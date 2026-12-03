import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parsePackDetail, parsePackList } from "../src/contract/contract.pack.validate.ts";
import type { PackDetail, PackMemberView } from "../src/contract/contract.pack.ts";
import { PackDetailView } from "../src/web/pages/pack.detail.page.tsx";
import { PackCard } from "../src/web/components/pack.card.tsx";
import { CandidateList, type Candidate } from "../src/web/components/pack.member.picker.tsx";
import { PackRoster } from "../src/web/components/pack.roster.tsx";
import { PacksPage } from "../src/web/pages/packs.page.tsx";
import { PackBuildForm } from "../src/web/pages/pack.build.page.tsx";
import { PackRow } from "../src/web/pages/profile/packs.tab.tsx";
import { addMember, emptyPackForm, packFindings, publishBody, slugFromName, type DraftMember } from "../src/web/lib/packs.form.ts";
import { listMyPacks, publishPack, removePack, setPackListed } from "../src/web/lib/packs.client.ts";
import type { Me } from "../src/web/lib/account.client.ts";
import { packHref } from "../src/web/lib/path.route.ts";

const fixture = async (path: string) => JSON.parse(await Bun.file(`${import.meta.dir}/../fixtures/api/v1/${path}`).text());
const icon = { kind: "curated", name: "bot", color: "slate" } as const;
const view = (over: Partial<PackMemberView> = {}): PackMemberView => ({ id: "acme/a", version: "1.0.0", title: "Alpha", author: "acme", icon, tools: ["Read"], rating: { average: null, count: 0 }, status: "ok", ...over });
const detail = async (members: PackMemberView[]): Promise<PackDetail> => ({ ...parsePackList(await fixture("packs.json")).items[0]!, rules: "Be kind.\nShip small.", memberList: members, versions: [{ version: "1.0.0", createdAt: "2026-07-11T00:00:00Z", changelog: "First" }] });
const member = (i: number): DraftMember => ({ id: `acme/bot-${i}`, title: `Bot ${i}`, author: "acme", version: "1.0.0", versions: ["1.0.0"] });
const me = { id: 1, handle: "acme", displayName: "Acme", role: "user" } as Me;

describe("pack detail", () => {
  test("shows every member with its tools' risk badge, version, author and the hire hint", async () => {
    const d = await detail([view({ tools: ["Read", "Bash"] }), view({ id: "acme/b", title: "Beta", author: "zed", version: "1.2.0", tools: ["Write"] })]);
    const html = renderToStaticMarkup(<PackDetailView pack={d} marketUrl="https://market.test" />);
    for (const s of ["Alpha", "Beta", "by zed", "v1.2.0", "Low risk", "High risk", "Runs shell commands", "Medium risk", "Be kind.", "Hire in claude-manager", "claude-manager market add https://market.test"]) expect(html).toContain(s);
    expect(html).not.toContain("Withdrawn");
  });
  test("a withdrawn member is flagged on the row and the page warns that the pack cannot be hired", async () => {
    const html = renderToStaticMarkup(<PackDetailView pack={await detail([view(), view({ id: "acme/b", title: "Beta", status: "withdrawn" })])} marketUrl="https://m.test" />);
    expect(html).toContain("Withdrawn");
    expect(html).toContain("Beta was withdrawn");
    expect(html).toContain(`role="alert"`);
  });
  test("an archived member says it is still hireable", async () => {
    const html = renderToStaticMarkup(<PackDetailView pack={await detail([view({ status: "archived" })])} marketUrl="https://m.test" />);
    expect(html).toContain("Archived");
    expect(html).toContain("can still be hired");
  });
  test("the fixture pack parses and its card links to the detail page", async () => {
    const [p] = parsePackList(await fixture("packs.json")).items;
    expect(parsePackDetail({ ...p!, rules: "", memberList: [view()], versions: [] }).id).toBe(p!.id);
    expect(renderToStaticMarkup(<PackCard pack={p!} />)).toContain(`href="${packHref(p!.id)}"`);
  });
});

describe("build a division", () => {
  test("a 16th member and a duplicate are refused with a reason", () => {
    let list: DraftMember[] = [];
    for (let i = 0; i < 15; i++) { const r = addMember(list, member(i)); expect(r.error).toBeNull(); list = r.members; }
    const full = addMember(list, member(99));
    expect(full.error).toContain("at most 15");
    expect(full.members).toHaveLength(15);
    const dup = addMember([member(1)], member(1));
    expect(dup.error).toContain("already in the roster");
    expect(dup.members).toHaveLength(1);
  });
  test("the picker disables a duplicate and every Add once the roster is full", () => {
    const c: Candidate[] = [member(1), member(2)].map((m) => ({ ...m, icon }));
    const dup = renderToStaticMarkup(<CandidateList candidates={c} taken={["acme/bot-1"]} full={false} onAdd={() => {}} />);
    expect(dup).toMatch(/<button[^>]*disabled[^>]*aria-label="Add Bot 1"/);
    expect(dup).not.toMatch(/disabled[^>]*aria-label="Add Bot 2"/);
    const full = renderToStaticMarkup(<CandidateList candidates={c} taken={[]} full onAdd={() => {}} />);
    expect(full.match(/Roster full/g)).toHaveLength(2);
  });
  test("findings block an empty roster, more than 15 bots, duplicates and over-long fields", () => {
    const ok = { ...emptyPackForm(), slug: "team", name: "Team", purpose: "Does things", members: [member(1)] };
    expect(packFindings(ok, true)).toEqual([]);
    expect(packFindings({ ...ok, members: [] }, true).map((f) => f.field)).toEqual(["members"]);
    expect(packFindings({ ...ok, members: Array.from({ length: 16 }, (_, i) => member(i)) }, true)[0]?.message).toContain("at most 15");
    expect(packFindings({ ...ok, members: [member(1), member(1)] }, true)[0]?.message).toContain("only once");
    expect(packFindings({ ...ok, name: "x".repeat(61), purpose: "", slug: "Bad Slug" }, true).map((f) => f.field).sort()).toEqual(["name", "purpose", "slug"]);
    expect(slugFromName(" Review Team! ")).toBe("review-team");
  });
  test("the form renders labelled fields with counters and a publish button; an existing pack locks the slug", () => {
    const html = renderToStaticMarkup(<PackBuildForm me={me} initial={{ ...emptyPackForm(), slug: "team", members: [member(1)] }} existing={false} />);
    for (const s of ["Name", "Purpose", "Rules", "0/60", "0/200", "0/1000", "Roster", "1/15", "Publish division", `aria-label="Remove Bot 1"`]) expect(html).toContain(s);
    const ex = renderToStaticMarkup(<PackBuildForm me={me} initial={{ ...emptyPackForm(), slug: "team", name: "Team" }} existing />);
    expect(ex).toMatch(/<input[^>]*disabled[^>]*value="team"/);
    expect(ex).toContain("Publish new version");
  });
  test("the roster offers move and remove with names, and the first/last move buttons are disabled", () => {
    const html = renderToStaticMarkup(<PackRoster members={[member(1), member(2)]} onChange={() => {}} />);
    expect(html).toMatch(/disabled[^>]*aria-label="Move Bot 1 up"/);
    expect(html).toMatch(/disabled[^>]*aria-label="Move Bot 2 down"/);
    expect(html).toContain(`aria-label="Remove Bot 2"`);
  });
});

describe("browse and manage", () => {
  test("the list page is labelled, offers filters and starts in a loading state", () => {
    const html = renderToStaticMarkup(<PacksPage route={{ path: "/divisions", params: new URLSearchParams() }} />);
    for (const s of ["Divisions", "Market sections", "Sort", "All divisions", `aria-label="Loading divisions"`, `href="/build/division"`, "New division", `href="/divisions?category=review"`]) expect(html).toContain(s);
  });
  test("my divisions: status chip, unlist for a listed pack, list for an unlisted one, new-version link, no list toggle once withdrawn", async () => {
    const [p] = parsePackList(await fixture("packs.json")).items;
    const row = (status: "listed" | "unlisted" | "withdrawn") => renderToStaticMarkup(<PackRow pack={{ ...p!, status, statusBy: "author" }} onList={() => {}} onDelete={() => {}} />);
    expect(row("listed")).toContain("Unlist");
    expect(row("listed")).toContain(`href="/build/division?pack=${encodeURIComponent(p!.id)}"`);
    expect(row("listed")).toContain("Manage members");
    expect(row("unlisted")).toContain("Unlisted");
    expect(row("withdrawn")).not.toMatch(/>(Un)?[Ll]ist</);
    expect(row("withdrawn")).toContain("Withdrawn");
  });
});

describe("pack client against the API", () => {
  const real = globalThis.fetch;
  const seen: { method: string; path: string; body: unknown }[] = [];
  const stub = (res: () => Response) => { globalThis.fetch = (async (path: string, init: RequestInit) => { seen.push({ method: init.method!, path, body: init.body && JSON.parse(String(init.body)) }); return res(); }) as typeof fetch; };
  afterEach(() => { globalThis.fetch = real; seen.length = 0; });

  test("removing a pack is PATCH status removed (there is no DELETE route)", async () => {
    stub(() => new Response(null, { status: 204 }));
    await removePack("acme/team");
    expect(seen).toEqual([{ method: "PATCH", path: "/v1/packs/acme/team", body: { status: "removed" } }]);
  });
  test("list and unlist PATCH the listed/unlisted status", async () => {
    stub(() => new Response(null, { status: 204 }));
    await setPackListed("acme/team", false);
    await setPackListed("acme/team", true);
    expect(seen.map((s) => s.body)).toEqual([{ status: "unlisted" }, { status: "listed" }]);
  });
  test("my packs: the API's withdrawn flag becomes the withdrawn status; status stays listed or unlisted", async () => {
    const [p] = parsePackList(await fixture("packs.json")).items;
    stub(() => Response.json({ items: [{ ...p, status: "listed", withdrawn: false }, { ...p, status: "unlisted", withdrawn: false }, { ...p, status: "listed", withdrawn: true }] }));
    expect((await listMyPacks()).map((x) => x.status)).toEqual(["listed", "unlisted", "withdrawn"]);
    expect(seen[0]).toMatchObject({ method: "GET", path: "/v1/me/packs" });
  });
  test("publishing POSTs the form body and resolves to the id the API returns", async () => {
    stub(() => Response.json({ id: "acme/team", version: "1.0.0", status: "listed", warnings: [] }, { status: 201 }));
    const body = publishBody({ ...emptyPackForm(), slug: "team", name: "Team", purpose: "p", version: "1.0.0", members: [member(1)] });
    expect(await publishPack("acme", body)).toBe("acme/team");
    expect(seen[0]).toMatchObject({ method: "POST", path: "/v1/packs", body: { slug: "team", members: [{ id: "acme/bot-1", version: "1.0.0" }] } });
  });
});
