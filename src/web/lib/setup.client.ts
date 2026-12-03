/** Client for the first-run wizard, the admin Settings page and the local admin sign-in (src/settings/setup.api.ts). */
import { sendJson } from "./account.client.ts";

/** Setting values keyed by the env var that can override them (e.g. BUILDER_BASE_URL). */
export type Settings = Record<string, string>;
export interface SetupStatus {
  setUp: boolean;
  canSetUp: boolean;
  siteName: string | null;
  googleSignIn: boolean;
  githubSignIn: boolean;
  localSignIn: boolean;
  signingKey: { keyId: string; publicKey: string; fingerprint: string };
}
export interface SettingsView { values: Settings; secrets: Record<string, boolean>; fromEnv: string[] }
export interface PingResult { ok: boolean; status: number; message: string }

/** The one-time setup token from the console link (`/setup?token=…`), sent as X-Setup-Token. */
const tokenHeader = (token: string | null): Record<string, string> => (token ? { "x-setup-token": token } : {});

export const getSetupStatus = (token: string | null) => sendJson<SetupStatus>("GET", "/v1/setup/status", undefined, tokenHeader(token)).then((s) => s!);
/** Wizard step 1: saves the origin and Google client; the response sets the one-time super-admin claim cookie. */
export const runSetup = (settings: Settings, token: string | null) => sendJson<SettingsView>("POST", "/v1/setup", { settings }, tokenHeader(token));
export const testAi = (settings: Settings, token: string | null) => sendJson<PingResult>("POST", "/v1/setup/test-ai", { settings }, tokenHeader(token)).then((r) => r!);
export const getSettings = () => sendJson<SettingsView>("GET", "/v1/admin/settings").then((r) => r!);
export const saveSettings = (settings: Settings) => sendJson<SettingsView>("PUT", "/v1/admin/settings", { settings }).then((r) => r!);
export const createAccount = (handle: string, password: string) => sendJson<{ id: number; handle: string }>("POST", "/v1/admin/users", { handle, password }).then((r) => r!);
/** Super admin: a one-time link that makes the Google account signing in with it super admin (24 h). */
export const createClaimLink = () => sendJson<{ url: string; expiresAt: number }>("POST", "/v1/admin/claim").then((r) => r!);
export const localLogin = (handle: string, password: string) => sendJson("POST", "/auth/local/login", { handle, password });

/** The address to offer as the new Public URL: the browser's origin when it differs from the saved PUBLIC_ORIGIN, else null. */
export function originMismatch(saved: string | undefined, current: string | undefined): string | null {
  return saved && current && saved.replace(/\/+$/, "") !== current ? current : null;
}
