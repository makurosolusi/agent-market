import { describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Page } from "../src/web/app.tsx";
import { chatReducer, initChat, type ChatAction, type ChatState } from "../src/web/lib/assistant.state.ts";
import type { AssistEvent } from "../src/web/lib/assistant.client.ts";
import { emptyForm, EXAMPLES, type BotForm, type Finding } from "../src/web/lib/builder.form.ts";
import { AssistantChat, announcementOf, blockedReason } from "../src/web/components/assistant.chat.tsx";
import { AssistantComposer } from "../src/web/components/assistant.composer.tsx";
import { BotSummary, DraftCard } from "../src/web/components/draft.card.tsx";
import { ChangeReview } from "../src/web/components/change.review.tsx";
import { AssistantBar } from "../src/web/components/assistant.bar.tsx";
import { AssistantPage } from "../src/web/pages/assistant.page.tsx";
import type { Me } from "../src/web/lib/account.client.ts";

const html = (el: ReactElement) => renderToStaticMarkup(el);
const noop = () => {};
const ev = (event: AssistEvent): ChatAction => ({ type: "event", event });
const run = (s: ChatState, ...as: ChatAction[]) => as.reduce(chatReducer, s);
// test-only fixtures
const bot: BotForm = { ...emptyForm(), title: "PR Reviewer", slug: "pr-reviewer", does: "Reviews pull requests for bugs", tools: [{ name: "Read", reason: "" }, { name: "Bash", reason: "run tests" }], prompt: "You review.\n\nSTATUS: DONE" };
const fix: Finding = { field: "tools", blocking: true, message: "Bash needs a reason (line 4)" };
const user: Me = { id: 1, handle: "ada", displayName: "Ada", role: "user" };

const chat = (s: ChatState, o: Partial<Parameters<typeof AssistantChat>[0]> = {}) =>
  html(<AssistantChat state={s} signedIn admin={false} offline={false} canRegenerate={false} onSend={noop} onRetry={noop} onRegenerate={noop} onUndo={noop} renderProposal={() => null} {...o} />);

describe("chat states", () => {
  test("first visit: welcome with every example as a button, log role, aria-busy off", () => {
    const h = chat(initChat("create", emptyForm()));
    expect(h).toContain("What should your bot do?");
    for (const x of EXAMPLES) expect(h).toContain(`>${x}</button>`);
    expect(h).toContain('role="log"');
    expect(h).toContain('aria-busy="false"');
  });

  test("signed out: examples are disabled and the composer asks to sign in, with manual building still offered", () => {
    expect(chat(initChat("create", emptyForm()), { signedIn: false })).toContain("Sign in to start the conversation.");
    const h = html(<AssistantComposer busy={false} signedIn={false} onSend={noop} onStop={noop} />);
    expect(h).toContain("Sign in to chat");
    expect(h).toContain('href="/build/advanced"');
    expect(h).not.toContain("<textarea");
  });

  test("thinking: busy log, thinking row, the Stop button with its Esc hint, no send button", () => {
    const s = run(initChat("create", emptyForm()), { type: "send", text: "Review PRs" });
    const h = chat(s);
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Thinking…");
    expect(h).toContain("Review PRs");
    const c = html(<AssistantComposer busy signedIn onSend={noop} onStop={noop} />);
    expect(c).toContain("Stop");
    expect(c).toContain("Esc to stop");
    expect(c).not.toContain(">Send<");
  });

  test("tool rows in plain words: the last one runs, finished ones are checked", () => {
    const s = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "tool", name: "update_draft", label: "Filling in the bot" }), ev({ type: "text", delta: "Here you go" }));
    expect(chat(s)).toContain("Filling in the bot");
    expect(chat(s)).not.toContain("Filling in the bot…");
    const r = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "tool", name: "update_draft", label: "Filling in the bot" }));
    expect(chat(r)).toContain("Filling in the bot…");
  });

  test("a question shows its suggested replies (44 px) and a free-text hint; answered ones collapse", () => {
    const asked = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "ask", id: "q", question: "How strict?", choices: ["Strict", "Friendly"], allowFree: true }), ev({ type: "done", messages: [], turnsLeft: 9 }));
    const h = chat(asked);
    expect(h).toContain("How strict?");
    expect(h).toContain("min-h-11");
    expect(h).toContain(">Strict</button>");
    expect(h).toContain("Or type your own answer below.");
    // once answered the choices collapse into the user's reply: only the question stays
    const answered = chat(run(asked, { type: "send", text: "Strict" }));
    expect(answered).toContain("How strict?");
    expect(answered).not.toContain("Suggested replies");
    expect(answered).not.toContain("Or type your own answer below.");
  });

  test("bot updated row: summary, changed field names, Undo only on the latest change", () => {
    const s = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "draft", form: bot, changed: ["title", "tools"], summary: "Named it and chose tools", findings: [] }), ev({ type: "done", messages: [], turnsLeft: 9 }));
    const h = chat(s);
    expect(h).toContain("Bot updated");
    expect(h).toContain("Changed: Name, Tools");
    expect(h).toContain(">Undo<");
    expect(chat(run(s, { type: "undo" }))).toContain("Change undone");
    expect(chat(run(s, { type: "undo" }))).not.toContain(">Undo<");
  });

  test("declined is a calm note, not an alert", () => {
    const s = run(initChat("create", emptyForm()), { type: "send", text: "write me a poem" }, ev({ type: "declined", message: "I can only help build bots." }), ev({ type: "done", messages: [], turnsLeft: 9 }));
    const h = chat(s);
    expect(h).toContain('role="note"');
    expect(h).toContain("I can only help build bots.");
    expect(h).not.toContain('role="alert"');
  });

  test("errors are alerts with Retry for transient causes; the cap and pause have their own wording and close the composer", () => {
    const err = (code: string, retry: boolean) => run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "error", code, message: "boom", retry }));
    const down = chat(err("model_error", true));
    expect(down).toContain('role="alert"');
    expect(down).toContain("The AI provider is not answering");
    expect(down).toContain(">Retry<");
    expect(chat(err("message_limit", false))).toContain("You have used today&#x27;s assistant messages");
    expect(chat(err("message_limit", false))).not.toContain(">Retry<");
    expect(chat(err("assistant_paused", false))).toContain("The assistant is paused for you today");
    expect(blockedReason(err("message_limit", false), false)).toBe("You have used today's assistant messages");
    expect(blockedReason(err("model_error", true), false)).toBeNull();
    const notSetUp = chat(err("builder_disabled", false), { admin: true });
    expect(notSetUp).toContain("The assistant is not set up yet");
    expect(notSetUp).toContain("Admin → Settings");
    expect(chat(err("unauthorized", false))).toContain("Sign in");
  });

  test("regenerate shows after a finished reply; a long chat shows the divider above the first remembered message", () => {
    const done = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "text", delta: "ok" }), ev({ type: "done", messages: [], turnsLeft: 9 }));
    expect(chat(done, { canRegenerate: true })).toContain("Regenerate");
    expect(chat(done)).not.toContain("Regenerate");
    const id = done.items[0]!.id;
    expect(chat({ ...done, contextFrom: id })).toContain("Earlier messages are no longer sent to the assistant");
    expect(chat(done)).not.toContain("Earlier messages");
  });

  test("one announcement per finished reply, none while streaming; remaining messages shown when low", () => {
    const busy = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "text", delta: "partial" }));
    expect(announcementOf(busy)).toBe("");
    const done = run(busy, ev({ type: "draft", form: bot, changed: ["title"], summary: "Named it", findings: [] }), ev({ type: "done", messages: [], turnsLeft: 2 }));
    expect(announcementOf(done)).toBe("Assistant: partial Bot updated. Named it");
    const h = chat(done);
    expect(h).toContain('role="status" aria-live="polite" class="sr-only">Assistant: partial');
    expect(h).toContain("2 assistant messages left today.");
  });
});

describe("composer", () => {
  test("keyboard hints, labelled textarea, a disabled reason in words, the length limit", () => {
    const h = html(<AssistantComposer busy={false} signedIn onSend={noop} onStop={noop} />);
    expect(h).toContain("Enter to send · Shift+Enter for a new line");
    expect(h).toContain('aria-label="Message to the assistant"');
    expect(h).toContain('maxLength="4000"');
    const off = html(<AssistantComposer busy={false} signedIn disabledReason="You are offline." onSend={noop} onStop={noop} />);
    expect(off).toContain("You are offline.");
    expect(off).toContain('aria-describedby="composer-off"');
    expect(off).toMatch(/<textarea[^>]*disabled/);
  });
});

describe("bot card", () => {
  const card = (o: Partial<Parameters<typeof BotSummary>[0]> = {}) =>
    html(<BotSummary form={bot} findings={[]} highlight={[]} checking={false} canUndo={false} busy={false} onUndo={noop} onAsk={noop} {...o} />);

  test("empty bot: placeholder; filled bot: name, job, capabilities in plain words with risk written out", () => {
    expect(card({ form: emptyForm() })).toContain("Your bot appears here as we talk.");
    const h = card();
    expect(h).toContain("PR Reviewer");
    expect(h).toContain("Reviews pull requests for bugs");
    expect(h).toContain("Reads files");
    expect(h).toContain("Runs shell commands");
    expect(h).toContain("High risk");
  });

  test("changed fields are tagged in words, not colour alone; Undo appears when there is something to undo", () => {
    expect(card({ highlight: ["does"] })).toContain(">Changed<");
    expect(card()).not.toContain(">Changed<");
    expect(card({ canUndo: true })).toContain(">Undo<");
  });

  test("findings are plain (no line suffix), blocking first, each with Ask assistant to fix; none means a clear all-good line", () => {
    const h = card({ findings: [{ field: "prompt", blocking: false, message: "Add a report" }, fix] });
    expect(h).toContain("Must fix: </span>Bash needs a reason<");
    expect(h).not.toContain("(line 4)</span>");
    expect(h.indexOf("Bash needs a reason")).toBeLessThan(h.indexOf("Add a report"));
    expect(h.match(/Ask assistant to fix/g)).toHaveLength(2);
    expect(card()).toContain("No problems found.");
    expect(card({ checking: true })).toContain("Checking…");
    expect(card()).toContain("Show details");
  });

  test("tabs: Bot and Preview with the right roles", () => {
    const h = html(<DraftCard form={bot} findings={[]} highlight={[]} checking={false} canUndo={false} busy={false} onUndo={noop} onAsk={noop} handle="ada" />);
    expect(h).toContain('role="tablist"');
    expect(h.match(/role="tab"/g)).toHaveLength(2);
    expect(h).toContain('aria-selected="true"');
  });
});

describe("edit proposal", () => {
  const before: BotForm = { ...bot };
  const after: BotForm = { ...bot, does: "Reviews PRs briefly", prompt: "You review.\nBe brief.\n\nSTATUS: DONE" };
  const proposal = run(initChat("edit", before), { type: "send", text: "make answers shorter" },
    ev({ type: "proposal", form: after, changed: ["does", "prompt"], summary: "Shorter answers", bump: "minor", changelog: "Shorter answers", findings: [] })).items.at(-1)!;
  const review = (o: Partial<Parameters<typeof ChangeReview>[0]> = {}) =>
    html(<ChangeReview item={proposal as never} current="1.2.0" saving={false} error={null} onAccept={noop} onReject={noop} onChange={noop} {...o} />);

  test("before → after per field, the instruction diff with +/- lines, the next version and the three actions", () => {
    const h = review();
    expect(h).toContain("Shorter answers");
    expect(h).toContain("Before: </span>Reviews pull requests for bugs");
    expect(h).toContain("After: </span>Reviews PRs briefly");
    expect(h).toContain("1 line added, 0 removed");
    expect(h).toContain("Added: ");
    expect(h).toContain("This publishes version 1.3.0");
    expect(h).toContain("Accept and publish 1.3.0");
    expect(h).toContain(">Reject<");
    expect(h).toContain("Change something");
  });

  test("saving and errors show; a blocking finding or an empty changelog stops Accept", () => {
    expect(review({ saving: true })).toContain("Saving…");
    expect(review({ error: "Version 1.3.0 already exists" })).toContain('role="alert"');
    const blocked = { ...proposal, changelog: "", findings: [fix] };
    expect(review({ item: blocked as never })).toMatch(/disabled=""[^>]*>.*?Fix 2 to accept/);
  });

  test("a decided proposal collapses to its status", () => {
    const h = review({ item: { ...proposal, status: "accepted" } as never });
    expect(h).toContain("Accepted");
    expect(h).not.toContain(">Reject<");
  });
});

describe("page", () => {
  test("/build is the chat for anyone: tablist for mobile, welcome, sign-in composer, Publish needs a bot first", () => {
    const h = html(<Page route={{ path: "/build", params: new URLSearchParams() }} me={{ state: "ready", data: null }} />);
    expect(h).toContain("What should your bot do?");
    expect(h).toContain("Sign in to chat");
    expect(h).toContain('role="tablist" aria-label="Assistant"');
    expect(h).toContain("New bot");
    expect(h).toMatch(/<button type="button" disabled=""[^>]*><svg.*?<\/svg>Publish</);
    expect(h).toContain("Advanced editor");
  });

  test("signed in: message box instead of the sign-in prompt; the bar menu has Start over, Advanced editor, Clear chat", () => {
    const h = html(<AssistantPage me={user} />);
    expect(h).toContain('aria-label="Message to the assistant"');
    for (const x of ["Start over", "Advanced editor", "Clear chat"]) expect(h).toContain(x);
  });

  test("bar: create mode says how many problems block Publish; edit mode links to the market instead", () => {
    const bar = (o: Partial<Parameters<typeof AssistantBar>[0]> = {}) =>
      html(<AssistantBar title="PR Reviewer" edit={null} blocking={0} checking={false} busy={false} publishing={false} canPublish onPublish={noop} onStartOver={noop} onAdvanced={noop} onClearChat={noop} {...o} />);
    expect(bar({ blocking: 2 })).toContain("Fix 2 problems to publish");
    expect(bar()).toContain(">Publish<");
    const edit = bar({ edit: { id: "ada/pr", version: "1.2.0" } });
    expect(edit).toContain("Edit PR Reviewer");
    expect(edit).toContain("View in market · v1.2.0");
    expect(edit).not.toContain("Start over");
  });

  test("routes: /build/advanced keeps the old editor and stays open; an edit path with ?advanced=1 keeps the old edit page", () => {
    const adv = html(<Page route={{ path: "/build/advanced", params: new URLSearchParams() }} me={{ state: "ready", data: null }} />);
    expect(adv).toContain("Create a bot");
    const edit = html(<Page route={{ path: "/build/ada/pr", params: new URLSearchParams("advanced=1") }} me={{ state: "ready", data: user }} />);
    expect(edit).toContain('aria-label="Loading bot"');
    const chatEdit = html(<Page route={{ path: "/build/ada/pr", params: new URLSearchParams() }} me={{ state: "ready", data: user }} />);
    expect(chatEdit).toContain('aria-label="Loading"');
    expect(chatEdit).not.toContain("Loading bot");
  });
});
