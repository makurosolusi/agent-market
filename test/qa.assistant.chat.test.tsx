// QA regression tests for bugs found by driving /build in a real browser (feat/build-assistant). Each test fails today on purpose.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantChat, blockedReason } from "../src/web/components/assistant.chat.tsx";
import { chatReducer, initChat, loadChat, restoreChat, saveChat, type ChatAction, type ChatState } from "../src/web/lib/assistant.state.ts";
import { emptyForm } from "../src/web/lib/builder.form.ts";

const noop = () => {};
const run = (s: ChatState, ...as: ChatAction[]) => as.reduce(chatReducer, s);
const chat = (s: ChatState, o: Partial<Parameters<typeof AssistantChat>[0]> = {}) =>
  renderToStaticMarkup(<AssistantChat state={s} signedIn admin={false} offline={false} canRegenerate={false} onSend={noop} onRetry={noop} onRegenerate={noop} onUndo={noop} renderProposal={() => null} {...o} />);
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

describe("qa: assistant chat", () => {
  test("a signed-in user who is offline is never told to sign in", () => {
    // Repro: open /build signed in, go offline, look at the empty chat: it says "Sign in to start the conversation."
    expect(chat(initChat("create", emptyForm()), { offline: true })).not.toContain("Sign in to start the conversation.");
  });

  test("edit mode does not open with the create-a-new-bot welcome and example goals", () => {
    // Repro: open /build/<author>/<slug> with an empty chat: "What should your bot do?" and "Red team: find security holes..." (they would start a new bot).
    const h = chat(initChat("edit", emptyForm()));
    expect(h).not.toContain("What should your bot do?");
    expect(h).not.toContain("Red team: find security holes in my web app");
  });

  test.each(["assistant_paused", "message_limit", "builder_budget"])("a restored chat that ended in %s does not keep the composer locked", (code) => {
    // Repro: hit the daily cap or get paused, raise the limit in /dev (or wait for midnight UTC), reload /build: the composer stays disabled until Clear chat.
    const store = memory();
    const s = run(initChat("create", emptyForm()), { type: "send", text: "hello" }, { type: "event", event: { type: "error", code, message: "", retry: false } });
    expect(blockedReason(s, false)).not.toBeNull(); // sanity: blocked right after the error
    saveChat(store, "ann", "new", s);
    const back = restoreChat("create", loadChat(store, "ann", "new")!);
    expect(blockedReason(back, false)).toBeNull();
  });
});
