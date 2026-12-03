import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildAgentMd } from "../src/builder/builder.service.ts";
import { KNOWN_TOOLS } from "../src/publish/agent.lint.ts";
import { Page } from "../src/web/app.tsx";
import { privateNotice } from "../src/web/pages/detail.page.tsx";
import {
  agentMdOf, AUTOSAVE_KEY, descriptionOf, emptyForm, EXAMPLES, findingsOf, formFromDraft, hintsOf, loadSaved, localFindings, saveState,
  splitDescription, STATUS_SECTION, TOOL_GROUPS, withTitle, type BotForm,
} from "../src/web/lib/builder.form.ts";
import { draftErrorView } from "../src/web/lib/builder.error.ts";
import type { LintReport } from "../src/web/lib/builder.client.ts";
import { MarketError } from "../src/web/lib/market.client.ts";
import { DraftError, StartStep } from "../src/web/components/builder.start.tsx";
import { IdentitySection, InstructionsSection, JobSection, ToolsSection } from "../src/web/components/builder.sections.tsx";
import { blockingCount, PublishAction, Published, ReviewSection } from "../src/web/components/builder.review.tsx";
import { BuilderPreview } from "../src/web/components/builder.preview.tsx";
import { BuilderPage } from "../src/web/pages/builder.page.tsx";
import { Archived, SaveAction } from "../src/web/pages/builder.edit.page.tsx";
import { parseAgentMd } from "../src/publish/agent.parse.ts";
import { bumpVersion, changesOf, formFromAgent } from "../src/web/lib/builder.edit.ts";
import { needFor } from "../src/web/components/require.role.tsx";
import { parseAgentDetail } from "../src/contract/contract.validate.ts";

const html = (el: ReactElement) => renderToStaticMarkup(el);
const noop = () => {};
const start = { goal: "", category: "", tone: "", access: "" };
const startStep = (o: Partial<Parameters<typeof StartStep>[0]> = {}) =>
  html(<StartStep start={start} onChange={noop} signedIn drafting={false} error={null} onDraft={noop} onCancel={noop} onScratch={noop} {...o} />);
// test-only fixture: a complete, publishable bot
const form: BotForm = {
  ...emptyForm(), title: "PR Reviewer", slug: "pr-reviewer", icon: { kind: "bot", name: "reviewer", color: "orange" }, category: "review", tags: "review, typescript",
  does: "Reviews a pull request diff for correctness bugs and risky changes", when: "a PR is ready for review", notFor: "style nits",
  tools: [{ name: "Read", reason: "read changed files" }, { name: "Grep", reason: "find callers" }],
  prompt: `You are a careful code reviewer.\n\n## Steps\n1. Read the diff.\n\n${STATUS_SECTION}\n`,
};
const section = (C: typeof JobSection, findings = findingsOf(null), f = form) => html(<C form={f} set={noop} findings={findings} />);

/** In-memory Storage stand-in for localStorage. */
function memoryStore(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; } };
}

describe("builder form model", () => {
  test("agent.md matches the server's assembly, and the description round-trips through does / when / not for", () => {
    expect(agentMdOf(form)).toBe(buildAgentMd(form.slug, descriptionOf(form), form.tools.map((t) => t.name), form.prompt));
    expect(descriptionOf({ does: "Reviews PRs.", when: "a PR is open", notFor: "style" })).toBe("Reviews PRs. Use when a PR is open. Not for style.");
    expect(splitDescription("Reviews PRs. Use when a PR is open. Not for style.")).toEqual({ does: "Reviews PRs", when: "a PR is open", notFor: "style" });
    expect(splitDescription("Just one sentence")).toEqual({ does: "Just one sentence", when: "", notFor: "" });
  });

  test("slug follows the name until edited; tool groups cover every known tool once", () => {
    expect(withTitle(emptyForm(), "My Red Team!").slug).toBe("my-red-team");
    expect(withTitle({ ...emptyForm(), slug: "keep", slugEdited: true }, "Other").slug).toBe("keep");
    expect(TOOL_GROUPS.flatMap((g) => g.tools).sort()).toEqual([...KNOWN_TOOLS].sort());
  });

  test("structured start inputs become hints; an AI draft becomes an editable form", () => {
    expect(hintsOf({ goal: "x", category: "security", tone: "strict", access: "read" })).toBe("Category: security. Tone: strict. Tool access: read only (least privilege).");
    expect(hintsOf(start)).toBe("");
    const f = formFromDraft({ name: "red-team", description: "Finds holes. Use when shipping. Not for attacks.", prompt: "p STATUS:", tools: [{ name: "Read", reason: "r" }], category: "security", tags: ["a", "b"], icon: { name: "knight", color: "red" }, iconRef: "knight:red", agentMd: "" });
    expect(f).toMatchObject({ title: "Red Team", slug: "red-team", does: "Finds holes", when: "shipping", notFor: "attacks", tags: "a, b", icon: { kind: "bot", name: "knight", color: "red" } });
  });

  test("local checks: a complete bot passes; an empty one is told what is missing", () => {
    expect(localFindings(form)).toEqual([]);
    expect(localFindings({ ...emptyForm(), prompt: "x" }).map((f) => f.field)).toEqual(["slug", "description", "prompt"]);
  });
});

describe("start step", () => {
  test("AI mode: goal textarea, example chips, optional structured guidance, Draft with AI", () => {
    const h = startStep();
    expect(h).toContain("What should the bot do?");
    for (const x of EXAMPLES) expect(h).toContain(`data-example="${x}"`);
    expect(h).toContain("Guide the draft (optional)");
    expect(h).toContain("Tools allowed");
    expect(h).not.toContain("Hints");
    expect(h).toContain("Draft with AI");
  });

  test("a chosen example chip is the textarea's text and shows as pressed", () => {
    const h = startStep({ start: { ...start, goal: EXAMPLES[1] } });
    expect(h).toMatch(new RegExp(`<textarea[^>]*>${EXAMPLES[1]}</textarea>`));
    expect(h).toContain(`aria-pressed="true" class="min-h-11 rounded-full border px-3 text-left text-sm hover:bg-surface-hover aria-pressed:border-ring aria-pressed:bg-muted">${EXAMPLES[1]}`);
  });

  test("exactly two ways to start, Build with AI and Build manually; manual needs no sign-in", () => {
    const h = startStep({ signedIn: false });
    expect(h.match(/name="start-mode"/g)).toHaveLength(2);
    expect(h).toContain("Build with AI");
    expect(h).toContain("Build manually");
    expect(h).not.toContain("template");
    expect(h).toContain("Sign in to draft with AI");
    expect(h).toContain('href="/login?next=%2Fbuild"');
    expect(startStep({ initialMode: "manual", signedIn: false })).toContain("Open the editor");
  });

  test("drafting shows the skeleton, expected wait, cancel and a switch to manual", () => {
    const h = startStep({ drafting: true });
    expect(h).toContain("Drafting… usually 10–20 s");
    expect(h).toContain(">Cancel<");
    expect(h).toContain("Build manually instead");
    expect(h).not.toContain("Draft with AI");
  });
});

describe("draft errors", () => {
  const msg = "Provider said: invalid x-api-key. You can also use the manual editor";
  test("shows the server message verbatim with retry, manual and (admins only) Admin → Settings", () => {
    const e = new MarketError(502, "model_error", msg);
    const admin = html(<DraftError view={draftErrorView(e, true)} onRetry={noop} onManual={noop} />);
    expect(admin).toContain("The AI could not write a draft");
    expect(admin).toContain(msg);
    expect(admin).toContain("Try again");
    expect(admin).toContain("Build manually instead");
    expect(admin).toContain('href="/admin/settings"');
    expect(admin).not.toContain("Something went wrong");
    expect(html(<DraftError view={draftErrorView(e, false)} onRetry={noop} onManual={noop} />)).not.toContain("/admin/settings");
  });

  test("each failure gets the right next action", () => {
    expect(draftErrorView(new MarketError(401, "unauthorized", "sign in"), false)).toMatchObject({ signIn: true });
    expect(draftErrorView(new MarketError(503, "builder_disabled", "off"), true)).toMatchObject({ retry: false, manual: true, settings: true });
    expect(draftErrorView(new MarketError(429, "draft_limit", "limit"), true)).toMatchObject({ retry: false, manual: true, settings: false });
    expect(draftErrorView(new MarketError(0, "network", "down"), false)).toMatchObject({ retry: true, message: "down" });
  });
});

describe("editor sections", () => {
  const report: LintReport = {
    ok: false, quality: 40, reviewReasons: ["mcp-tool"],
    issues: [{ code: "bad_description", message: "description must be 20-1024 characters (is 5)", field: "description", line: 3 }],
    scan: { verdict: "block", findings: [{ rule: "pipe-to-shell", line: 9, message: "downloads and pipes into a shell", severity: "block" }, { rule: "env-file", line: 4, message: "mentions .env files", severity: "warn" }] },
  };
  const fs = findingsOf(report);

  test("findings land at the field they concern: lint by field, scan by agent.md line", () => {
    expect(fs.map((f) => [f.field, f.blocking])).toEqual([["description", true], ["prompt", true], ["tools", false]]);
    expect(section(JobSection, fs)).toContain("description must be 20-1024 characters");
    expect(section(InstructionsSection, fs)).toContain("downloads and pipes into a shell (line 9)");
    expect(section(ToolsSection, fs)).toContain("Review: </span>mentions .env files");
    expect(section(IdentitySection, fs)).not.toContain("description must be");
    expect(section(JobSection, fs)).not.toContain("pipes into a shell");
  });

  test("identity: name, slug, bot face picker, category, tags, license", () => {
    const h = section(IdentitySection);
    for (const s of ["Name", "Slug", "Category", "Tags", "License", 'value="pr-reviewer"', "See all faces"]) expect(h).toContain(s);
  });

  test("job: does / when / not-for with helpers, counter and the description as published", () => {
    const h = section(JobSection);
    for (const s of ["What it does", "Use it when", "Not for", `${descriptionOf(form).length}/1024`, descriptionOf(form)]) expect(h).toContain(s);
  });

  test("instructions: word count, and a STATUS reminder only when the report is missing", () => {
    expect(section(InstructionsSection)).toContain("words");
    expect(section(InstructionsSection)).not.toContain("Add report section");
    expect(section(InstructionsSection, [], { ...form, prompt: "Do things" })).toContain("Add report section");
  });

  test("tools: grouped Read / Edit / Run / Web with risk labels and a least-privilege hint", () => {
    const h = section(ToolsSection);
    for (const g of ["Read", "Edit", "Run", "Web"]) expect(h).toContain(`<legend class="px-1 text-sm font-medium">${g}</legend>`);
    expect(h).toContain("High risk");
    expect(h).toContain("Least privilege");
    expect(h).toContain("Why: find callers");
  });

  test("review: blocking findings disable publish; signed out asks to sign in; in review after a queued publish", () => {
    const review = (signedIn: boolean) => html(
      <ReviewSection findings={fs} checking={false} signedIn={signedIn} quality={40} reviewReasons={["mcp-tool"]} onGo={noop}>
        <PublishAction signedIn={signedIn} blocking={blockingCount(fs)} checking={false} busy={false} error={null} onPublish={noop} />
      </ReviewSection>);
    expect(review(true)).toContain("Fix 2 problems to publish");
    expect(review(true)).toMatch(/<button[^>]*disabled=""[^>]*>(<svg[^]*?<\/svg>)?Fix 2 problems/);
    expect(review(true)).toContain("Fix in Job");
    expect(review(false)).toContain("Sign in to publish");
    expect(html(<Published id="me/red-team" status="review" onAnother={noop} />)).toContain("In review");
    const listed = html(<Published id="me/red-team" status="listed" onAnother={noop} />);
    expect(listed).toContain("Published");
    expect(listed).toContain(">Share link<");
    expect(listed).toContain(">Open<");
    expect(html(<Published id="me/red-team" status="review" onAnother={noop} />)).not.toContain("Share link");
  });

  test("preview renders the real market card with the bot's face, name, purpose, category and tool risk", () => {
    const h = html(<BuilderPreview form={form} handle="me" />);
    for (const s of ["PR Reviewer icon", "PR Reviewer", "by me", "review", "Low risk", "Reviews a pull request diff"]) expect(h).toContain(s);
  });
});

describe("builder page", () => {
  const g = globalThis as { localStorage?: Storage };
  afterEach(() => { delete g.localStorage; });

  test("autosave: a saved bot is restored with a notice; junk in storage is ignored", () => {
    const s = (g.localStorage = memoryStore());
    saveState(s, { step: "job", start: { ...start, goal: "audit my app" }, form: { ...form, does: "Restored text here" } }, Date.UTC(2026, 11, 1));
    expect(loadSaved(s)?.step).toBe("job");
    const h = html(<BuilderPage me={null} />);
    expect(h).toContain("Restored your unsaved bot");
    expect(h).toContain("Restored text here");
    expect(h).toContain('aria-current="step"');
    s.setItem(AUTOSAVE_KEY, "{not json");
    expect(loadSaved(s)).toBeNull();
  });

  test("/build/advanced is open to signed-out visitors (no sign-in redirect)", () => {
    const h = html(<Page route={{ path: "/build/advanced", params: new URLSearchParams() }} me={{ state: "ready", data: null }} />);
    expect(h).toContain("Create a bot");
    expect(h).toContain("Sign in to draft with AI");
  });
});

const detail = parseAgentDetail(await Bun.file(`${import.meta.dir}/../fixtures/api/v1/agents/acme/code-reviewer.json`).json());

describe("edit mode", () => {
  const md = buildAgentMd("code-reviewer", "Reviews diffs for bugs. Use when a PR is open. Not for style.", ["Read", "Grep"], "You review code.\n\nSTATUS: DONE");
  const loaded = formFromAgent(detail, md);

  test("a published bot loads into the form: listing from the detail, job / prompt / tools from its agent.md; slug locked", () => {
    expect(loaded).toMatchObject({ title: detail.title, slug: "code-reviewer", slugEdited: true, category: detail.category, does: "Reviews diffs for bugs", when: "a PR is open", notFor: "style", prompt: "You review code.\n\nSTATUS: DONE" });
    expect(loaded.tools.map((t) => t.name)).toEqual(["Read", "Grep"]);
    expect(agentMdOf(loaded)).toBe(md);
    expect(withTitle(loaded, "Renamed").slug).toBe("code-reviewer");
    expect(html(<IdentitySection form={loaded} set={noop} findings={[]} lockSlug />)).toMatch(/value="code-reviewer" readOnly=""|readOnly="" [^>]*value="code-reviewer"/);
  });

  test("extra frontmatter keys survive an edit; model and effort are editable; blocked keys are dropped", () => {
    const rich = md.replace("tools: Read, Grep\n", "tools: Read, Grep\nmodel: sonnet\ncolor: blue\nhooks:\n  PreToolUse: x\nmcpServers: foo\npermissionMode: plan\neffort: high\nskills:\n  - a\n  - b\n");
    const f = formFromAgent(detail, rich);
    expect(f).toMatchObject({ model: "sonnet", effort: "high", extraFm: "color: blue\nskills:\n  - a\n  - b" });
    const next = agentMdOf({ ...f, prompt: "Changed", effort: "low" });
    const fm = parseAgentMd(next);
    expect(fm.fm).toMatchObject({ model: "sonnet", color: "blue", effort: "low", skills: ["a", "b"] });
    for (const k of ["hooks", "mcpServers", "permissionMode"]) expect(fm.fm).not.toHaveProperty(k);
    expect(fm.body).toBe("Changed\n");
    expect(changesOf(f, { ...f, effort: "low" })).toEqual({ listing: false, version: true });
    expect(agentMdOf({ ...f, model: "", effort: "", extraFm: "" })).toBe(md);
  });

  test("listing-only edits patch in place; instructions or tools need a new version", () => {
    expect(changesOf(loaded, loaded)).toEqual({ listing: false, version: false });
    expect(changesOf(loaded, { ...loaded, title: "New name", tags: "a" })).toEqual({ listing: true, version: false });
    expect(changesOf(loaded, { ...loaded, prompt: "Changed" })).toEqual({ listing: false, version: true });
    expect(changesOf(loaded, { ...loaded, tools: [] })).toEqual({ listing: false, version: true });
  });

  test("version bumps", () => {
    expect(bumpVersion("1.0.0", "patch")).toBe("1.0.1");
    expect(bumpVersion("1.0.3", "minor")).toBe("1.1.0");
    expect(bumpVersion("1.4.2-beta.1", "major")).toBe("2.0.0");
  });

  test("save panel says which version it publishes and requires a note", () => {
    const panel = (note: string) => html(<SaveAction change={{ listing: false, version: true }} current="1.0.0" next="1.1.0" bump="minor" onBump={noop} note={note} onNote={noop}
      blocking={note ? 0 : 1} busy={false} disabled={false} error={null} onSave={noop} />);
    expect(panel("")).toContain("This publishes version 1.1.0");
    expect(panel("")).toContain("Say what changed in this version.");
    expect(panel("")).toMatch(/disabled=""[^>]*>Fix 1 problem to save/);
    expect(panel("Tighter steps")).toContain("Save and publish 1.1.0");
    expect(html(<SaveAction change={{ listing: true, version: false }} current="1.0.0" next="1.0.1" bump="patch" onBump={noop} note="" onNote={noop}
      blocking={0} busy={false} disabled={false} error={null} onSave={noop} />)).toContain(">Save changes<");
  });

  test("an archived bot says to unarchive first, with the button only for its author", () => {
    expect(html(<Archived id="acme/code-reviewer" canAct onDone={noop} />)).toContain("Unarchive it first");
    expect(html(<Archived id="acme/code-reviewer" canAct onDone={noop} />)).toContain(">Unarchive</button>");
    expect(html(<Archived id="acme/code-reviewer" canAct={false} onDone={noop} />)).not.toContain("<button");
  });

  test("/build/:author/:slug needs sign-in; /build itself does not", () => {
    expect(needFor("/build/acme/code-reviewer")).toBe("user");
    expect(needFor("/build")).toBeNull();
    const h = html(<Page route={{ path: "/build/acme/code-reviewer", params: new URLSearchParams() }} me={{ state: "ready", data: null }} />);
    expect(h).toContain('aria-label="Loading"');
    expect(h).not.toContain("Edit ");
  });
});

describe("detail banner for a bot only its owner sees", () => {
  test("status and queue state map to the notice; public bots have none", () => {
    expect(privateNotice("review", "pending")).toBe("In review — only you and admins can see this.");
    expect(privateNotice("unlisted", null)).toBe("Unlisted — only you and admins can see this.");
    expect(privateNotice("draft", "rejected")).toContain("Rejected");
    expect(privateNotice("listed", "approved")).toBeNull();
  });
});
