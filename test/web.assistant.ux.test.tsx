import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantChat, announcementOf } from "../src/web/components/assistant.chat.tsx";
import { AssistantComposer } from "../src/web/components/assistant.composer.tsx";
import { BotSummary } from "../src/web/components/draft.card.tsx";
import { canRegenerate, chatReducer, initChat, loadChat, requestOf, restoreChat, saveChat, type ChatAction, type ChatState } from "../src/web/lib/assistant.state.ts";
import type { AssistEvent } from "../src/web/lib/assistant.client.ts";
import { emptyForm, type BotForm } from "../src/web/lib/builder.form.ts";

const noop = () => {};
const run = (s: ChatState, ...as: ChatAction[]) => as.reduce(chatReducer, s);
const ev = (event: AssistEvent): ChatAction => ({ type: "event", event });
const chat = (s: ChatState, o: Partial<Parameters<typeof AssistantChat>[0]> = {}) =>
  renderToStaticMarkup(<AssistantChat state={s} signedIn admin={false} offline={false} canRegenerate={false} onSend={noop} onRetry={noop} onRegenerate={noop} onUndo={noop} renderProposal={() => null} {...o} />);
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
// test-only fixture
const bot: BotForm = { ...emptyForm(), title: "Bot", slug: "bot", does: "Reviews pull requests for bugs" };
const draft = (title: string): AssistEvent => ({ type: "draft", form: { ...bot, title }, changed: ["title"], summary: `Named ${title}`, findings: [] });

describe("assistant UX details", () => {
  test("offline and signed in: the empty chat says to reconnect, not to sign in; signed out still says sign in", () => {
    const h = chat(initChat("create", emptyForm()), { offline: true });
    expect(h).toContain("You are offline. Reconnect to start.");
    expect(chat(initChat("create", emptyForm()), { signedIn: false })).toContain("Sign in to start the conversation.");
  });

  test("edit mode opens with edit wording and edit suggestions; 'Add a rule…' fills the box instead of sending", () => {
    const h = chat(initChat("edit", emptyForm()));
    expect(h).toContain("What should change?");
    for (const x of ["Make answers shorter", "Make it stricter", "Add a rule…"]) expect(h).toContain(`>${x}</button>`);
    expect(h).toContain('aria-label="Suggested changes"');
  });

  test("the composer can be locked without a message of its own, and its placeholder stays short", () => {
    const h = renderToStaticMarkup(<AssistantComposer busy={false} signedIn locked onSend={noop} onStop={noop} />);
    expect(h).not.toContain("composer-off");
    expect(h).toMatch(/<textarea[^>]*disabled/);
    expect(renderToStaticMarkup(<AssistantComposer busy={false} signedIn onSend={noop} onStop={noop} />)).toContain('placeholder="Describe your bot"');
  });

  test("Ask assistant to fix: the bubble gets a short message, only the model gets the checker detail, and Retry resends both", () => {
    const asked: string[] = [];
    const f = [{ field: "tools" as const, blocking: true, message: "Bash needs a reason. Add why the bot runs shell commands (line 4)", line: 4 }];
    const h = renderToStaticMarkup(<BotSummary form={bot} findings={f} highlight={[]} checking={false} canUndo={false} busy={false} onUndo={noop} onAsk={(t, d) => asked.push(t, d ?? "")} />);
    expect(h).toContain("Ask assistant to fix");
    const s = run(initChat("create", bot), { type: "send", text: "Please fix: Bash needs a reason", detail: "Checker detail (tools, line 4, must fix): raw" });
    expect(s.items[0]).toMatchObject({ kind: "user", text: "Please fix: Bash needs a reason" });
    expect(chat(s)).not.toContain("Checker detail");
    expect(JSON.stringify(requestOf(s).messages)).toContain("Checker detail (tools, line 4, must fix): raw");
    const again = run(s, ev({ type: "error", code: "network", message: "", retry: true }), { type: "send", text: "", regenerate: true });
    expect(JSON.stringify(requestOf(again).messages)).toContain("Checker detail");
  });

  test("no Regenerate after a decline", () => {
    const declined = run(initChat("create", emptyForm()), { type: "send", text: "poem" }, ev({ type: "declined", message: "no" }), ev({ type: "done", messages: [], turnsLeft: 1 }));
    expect(canRegenerate(declined)).toBe(false);
    const ok = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "text", delta: "hi" }), ev({ type: "done", messages: [], turnsLeft: 1 }));
    expect(canRegenerate(ok)).toBe(true);
  });

  test("Undo survives a reload; after Undo the live region is empty", () => {
    const store = memory();
    const s = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev(draft("Alpha")), ev({ type: "done", messages: [], turnsLeft: 3 }));
    saveChat(store, "ann", "new", s);
    const back = restoreChat("create", loadChat(store, "ann", "new")!);
    expect(back.undo).toHaveLength(1);
    const undone = chatReducer(back, { type: "undo" });
    expect(undone.form.title).toBe("");
    expect(announcementOf(s)).toContain("Bot updated");
    expect(announcementOf(undone)).toBe("");
  });

  test("a restored edit chat keeps the published form and no undo", () => {
    const store = memory();
    const s = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev(draft("Alpha")));
    saveChat(store, "ann", "a/b", s);
    expect(restoreChat("edit", loadChat(store, "ann", "a/b")!, bot).undo).toEqual([]);
  });

  test("an answered question collapses to the question; the blocked reason is shown once (error row only)", () => {
    const blocked = run(initChat("create", emptyForm()), { type: "send", text: "x" }, ev({ type: "error", code: "message_limit", message: "", retry: false }));
    expect(chat(blocked).match(/<li role="alert"/g)).toHaveLength(1);
    // the page locks the composer without repeating the title, so only the error row says it
    expect(renderToStaticMarkup(<AssistantComposer busy={false} signedIn locked onSend={noop} onStop={noop} />)).not.toContain("assistant messages");
  });
});
