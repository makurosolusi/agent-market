/** Plain-language wording for an assistant error code, and the actions that make sense next. */
export interface AssistErrorView {
  title: string;
  body: string;
  retry: boolean;
  signIn: boolean;
  /** Offer the advanced editor: the assistant cannot help right now but the form still works. */
  advanced: boolean;
  /** Admin-only link to Admin → Settings (the AI key is the problem). */
  settings: boolean;
  /** AI is not set up on this market: shown as a notice, not as a failed message. */
  notSetUp: boolean;
  /** Offer "Start a new chat": this conversation can never be answered. */
  newChat: boolean;
}

/** Each cause gets its own words; `message` (the server's text) is the fallback body for causes we have no copy for. */
export function assistantErrorView(code: string, message: string, retry: boolean, admin: boolean): AssistErrorView {
  const v = (title: string, body: string, o: Partial<AssistErrorView> = {}): AssistErrorView =>
    ({ title, body, retry: false, signIn: false, advanced: true, settings: false, notSetUp: false, newChat: false, ...o });
  if (code === "unauthorized") return v("Sign in to use the assistant", "The assistant needs an account. Your chat so far is kept on this device.", { signIn: true, advanced: false });
  if (code === "builder_disabled") return v("The assistant is not set up yet", admin ? "Add the AI key in Admin → Settings to turn it on." : "The market owner has not turned the AI assistant on. You can still build a bot with the advanced editor.", { settings: admin, notSetUp: true });
  if (code === "message_limit") return v("You have used today's assistant messages", "The daily limit resets tomorrow. Meanwhile the advanced editor works as usual, and your chat is kept.");
  if (code === "assistant_paused") return v("The assistant is paused for you today", "It stopped helping after several requests it cannot handle. It comes back tomorrow; the advanced editor is open now.");
  if (code === "bad_field") return v("That message could not be sent", message || "Check the message and try again.", { advanced: false });
  if (code === "builder_budget") return v("The market's AI budget for today is used up", "It resets tomorrow. You can keep going in the advanced editor.");
  if (code === "rate_limited") return v("You are sending messages too fast", "Wait a few seconds and try again.", { retry: true, advanced: false });
  if (code === "network") return v("Could not reach the market", "Check your connection, then try again. Your chat is kept.", { retry: true, advanced: false });
  if (code === "interrupted") return v("The reply was cut off", "The connection dropped before the assistant finished.", { retry: true, advanced: false });
  if (code === "request_rejected") return v("The assistant could not use this conversation", message || "The AI provider refused it, and trying again will not help. Start a new chat to continue.", { newChat: true });
  if (code === "assistant_config") return v("The assistant isn't set up correctly", admin ? "The AI provider refused the market's settings. Check the key and model in Admin → Settings." : "An admin needs to check the AI settings. You can still build a bot with the advanced editor.", { settings: admin });
  if (code === "model_error") return v("The AI provider is not answering", "This is usually short-lived. Try again in a moment.", { retry: true, settings: admin });
  return v("Something went wrong", message || "The assistant could not answer.", { retry: retry || code === "http_error" });
}
