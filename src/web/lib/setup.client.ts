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
export const runSetup = (settings: Settings, admin: { handle: string; password: string } | null, token: string | null) =>
  sendJson<SettingsView>("POST", "/v1/setup", { settings, admin }, tokenHeader(token));
export const testAi = (settings: Settings, token: string | null) => sendJson<PingResult>("POST", "/v1/setup/test-ai", { settings }, tokenHeader(token)).then((r) => r!);
export const getSettings = () => sendJson<SettingsView>("GET", "/v1/admin/settings").then((r) => r!);
export const saveSettings = (settings: Settings) => sendJson<SettingsView>("PUT", "/v1/admin/settings", { settings }).then((r) => r!);
export const createAccount = (handle: string, password: string) => sendJson<{ id: number; handle: string }>("POST", "/v1/admin/users", { handle, password }).then((r) => r!);
export const localLogin = (handle: string, password: string) => sendJson("POST", "/auth/local/login", { handle, password });
