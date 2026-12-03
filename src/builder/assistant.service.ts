/** One assistant turn: up to MAX_MODEL_CALLS model calls, running the tools the model asks for and emitting stream events. */
import type { Database } from "bun:sqlite";
import { ASSISTANT_DECLINE, logModeration } from "../db/index.ts";
import type { AssistantSettings } from "../settings/assistant.settings.ts";
import type { BotForm } from "../web/lib/builder.form.ts";
import { prepareHistory, withDraft, type Block, type Msg } from "./assistant.history.ts";
import { callModel, ModelConfigError, RequestRejectedError } from "./assistant.model.ts";
import { ASSISTANT_TOOLS, DECLINE_MESSAGE, systemPrompt, TOOL_ASK, TOOL_DECLINE, TOOL_UPDATE, type AssistantMode } from "./assistant.prompt.ts";
import type { Emit } from "./assistant.stream.ts";
import { applyPatch, checkForm, declineCategory, parseAsk, proposalMeta, reportForModel, summaryOf } from "./assistant.tools.ts";
import { costUsd, recordUsage, refundMessage, messagesOn, type BuilderConfig } from "./builder.limits.ts";
import { ModelError, type FetchLike } from "./builder.service.ts";

/** Model calls per user message (plan decision 8). */
export const MAX_MODEL_CALLS = 5;
export const DECLINE_ACTION = ASSISTANT_DECLINE;

export interface Turn {
  cfg: BuilderConfig;
  fetch: FetchLike;
  db: Database;
  userId: number;
  /** UTC day the message was counted on. */
  day: string;
  mode: AssistantMode;
  form: BotForm;
  /** Cleaned history ending with the user's new message. */
  history: Msg[];
  settings: AssistantSettings;
  now: () => number;
  signal: AbortSignal;
}

const LABELS: Record<string, string> = { [TOOL_UPDATE]: "Updating your bot", [TOOL_ASK]: "Preparing a question" };

/** The draft as the model sees it: the fields the tools can change. */
const draftJson = (f: BotForm): string =>
  JSON.stringify({ title: f.title, slug: f.slug, does: f.does, when: f.when, notFor: f.notFor, prompt: f.prompt, tools: f.tools, category: f.category, tags: f.tags, icon: f.icon });

function logDecline(t: Turn, category: string): void {
  // Only who, what kind and when: never the message or the model's reason.
  logModeration(t.db, { actorId: t.userId, action: DECLINE_ACTION, targetKind: "user", targetId: t.userId, reason: category, at: new Date(t.now()).toISOString() });
  console.warn(`assistant: declined user=${t.userId} category=${category}`);
}

export async function runTurn(t: Turn, emit: Emit): Promise<void> {
  const messages = withDraft(prepareHistory(t.history), draftJson(t.form));
  const out: Msg[] = [];
  let form = t.form;
  let streamed = false; // text deltas went out this turn
  let served = false; // something reached the person, so the message counts even if a later call fails
  const system = systemPrompt(t.mode);
  try {
    for (let call = 0; call < MAX_MODEL_CALLS; call++) {
      // Text streams live; if the model then declines, `declined.retract` tells the client to replace the turn's text with the notice.
      const ans = await callModel(t.cfg, t.fetch, { system, tools: ASSISTANT_TOOLS, messages: [...messages, ...out] }, t.signal, (delta) => { served = streamed = true; emit("text", { delta }); });
      recordUsage(t.db, t.userId, t.day, ans.inputTokens, ans.outputTokens, costUsd(t.cfg, ans.inputTokens, ans.outputTokens));
      if (!ans.content.length) throw new ModelError("model returned an empty answer", "The AI model answered with nothing; try again");
      const declining = ans.content.some((b) => b.type === "tool_use" && b.name === TOOL_DECLINE);
      const content = declining ? ans.content.filter((b) => b.type !== "text") : ans.content; // declined text stays out of the history
      out.push({ role: "assistant", content });
      const uses = content.filter((b) => b.type === "tool_use");
      if (!uses.length) break;
      const results: Block[] = [];
      let ended = false;
      for (const u of uses) {
        if (u.name === TOOL_DECLINE) {
          const category = declineCategory(u.input.category);
          logDecline(t, category);
          emit("declined", { message: DECLINE_MESSAGE, retract: streamed });
          ended = true;
        } else if (u.name === TOOL_ASK) {
          const ask = parseAsk(u.id, u.input);
          if (ask) { emit("tool", { name: u.name, label: LABELS[u.name] }); emit("ask", ask); ended = true; }
          else results.push({ type: "tool_result", tool_use_id: u.id, content: "Error: ask_user needs a question", is_error: true });
        } else if (u.name === TOOL_UPDATE) {
          emit("tool", { name: u.name, label: LABELS[u.name] });
          const { form: next, changed } = applyPatch(form, u.input, t.mode === "edit");
          form = next;
          const findings = checkForm(form);
          const summary = summaryOf(u.input.summary);
          emit(t.mode === "edit" ? "proposal" : "draft", { form, changed, summary, ...(t.mode === "edit" ? proposalMeta(u.input) : {}), findings });
          results.push({ type: "tool_result", tool_use_id: u.id, content: reportForModel(changed, findings) });
        } else results.push({ type: "tool_result", tool_use_id: u.id, content: "Error: unknown tool", is_error: true });
        served = true;
      }
      if (ended) break;
      out.push({ role: "user", content: results });
    }
  } catch (e) {
    if (t.signal.aborted) return;
    if (e instanceof ModelError && e.usage) recordUsage(t.db, t.userId, t.day, e.usage.inputTokens, e.usage.outputTokens, costUsd(t.cfg, e.usage.inputTokens, e.usage.outputTokens));
    if (!served) refundMessage(t.db, t.userId, t.day);
    const reason = e instanceof ModelError ? e.reason : "The assistant hit an unexpected problem; try again";
    console.error(`assistant: turn for user ${t.userId} failed: ${(e as Error).message.split(t.cfg.apiKey).join("***")}`);
    const rejected = e instanceof RequestRejectedError; // our own request was refused: a retry cannot help
    const config = e instanceof ModelConfigError;
    emit("error", { code: rejected ? "request_rejected" : config ? "assistant_config" : "model_error", message: reason, retry: !rejected && !config });
    return;
  }
  if (out.at(-1)?.role === "user") out.pop(); // call limit reached: the unanswered tool call gets a stub result next turn
  emit("done", { messages: out, turnsLeft: Math.max(0, t.settings.dailyMessagesPerUser - messagesOn(t.db, t.userId, t.day)) });
}
