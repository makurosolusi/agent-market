/** Plain-language view of a failed builder call: a headline, the server's own message, and what the author can do next. */
import { MarketError } from "./market.client.ts";

export interface ErrorView {
  title: string;
  /** The server's `message` text (or the network error), shown as is. */
  message: string;
  retry: boolean;
  manual: boolean;
  signIn: boolean;
  /** Link to Admin → Settings: only for admins, only when the AI provider is the problem. */
  settings: boolean;
}

/** AI provider problems an admin can fix in Admin → Settings (key unset, provider failing). */
const PROVIDER_CODES = new Set(["builder_disabled", "model_error"]);

export function draftErrorView(e: Error, admin: boolean): ErrorView {
  const code = e instanceof MarketError ? e.code : "network";
  const status = e instanceof MarketError ? e.status : 0;
  const v = (title: string, o: Partial<ErrorView> = {}): ErrorView =>
    ({ title, message: e.message, retry: false, manual: true, signIn: false, settings: admin && PROVIDER_CODES.has(code), ...o });
  if (status === 401) return v("Sign in to draft with AI", { signIn: true });
  if (code === "builder_disabled") return v("AI drafting is turned off on this market");
  if (code === "model_error") return v("The AI could not write a draft", { retry: true });
  if (code === "rate_limited") return v("Too many drafts in a minute", { retry: true });
  if (code === "draft_limit" || code === "builder_budget") return v("No AI drafts left today");
  if (code === "bad_field") return v("Check your description", { manual: false });
  if (status === 0) return v("Could not reach the market", { retry: true });
  return v("Drafting failed", { retry: true });
}
