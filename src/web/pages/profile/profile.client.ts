import { sendJson, type Me } from "@/lib/account.client.ts";

export interface MyHire { id: string; title: string; version: string; firstAt: string; lastAt: string }
export interface ApiToken { id: number; name: string; scopes: string[]; lastUsedAt: number | null; createdAt: number }
export interface NewToken extends ApiToken { token: string }

export const patchMe = (patch: { displayName?: string; handle?: string; showHiresPublic?: boolean }) => sendJson<Me>("PATCH", "/v1/me", patch);
export const listMyHires = (cursor?: string | null) => sendJson<{ items: MyHire[]; nextCursor: string | null; total?: number }>("GET", `/v1/me/hires${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
export const listTokens = async () => (await sendJson<{ tokens: ApiToken[] }>("GET", "/v1/me/tokens"))!.tokens;
export const createToken = (name: string, scopes: string[]) => sendJson<NewToken>("POST", "/v1/me/tokens", { name, scopes });
export const revokeToken = (id: number) => sendJson("DELETE", `/v1/me/tokens/${id}`);
const botPath = (id: string) => `/v1/agents/${id}`;
export const archiveBot = (id: string) => sendJson("POST", `${botPath(id)}/archive`);
export const unarchiveBot = (id: string) => sendJson("POST", `${botPath(id)}/unarchive`);
/** Soft delete; the API wants the slug typed back as `confirm`. */
const FLASH_KEY = "am:flash";
/** Remembers a message for the next page (a full navigation away from a page that no longer exists). */
export const setFlash = (text: string): void => sessionStorage.setItem(FLASH_KEY, text);
/** The message left by `setFlash`, if any; `clearFlash` forgets it once shown. */
export const peekFlash = (): string | null => (typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(FLASH_KEY));
export const clearFlash = (): void => sessionStorage.removeItem(FLASH_KEY);
export const DELETED_TEXT = "Deleted. You can ask an admin to restore it within 30 days.";
export const deleteBot = (id: string, confirm: string) => sendJson("DELETE", botPath(id), { confirm });
export const signOutEverywhere = () => sendJson("POST", "/v1/me/logout-all");
export const deleteAccount = () => sendJson("DELETE", "/v1/me");

/** Where "Connect Google" points once T2's sign-in lands (GET /auth/google/start); the server decides whether it is on. */
export const GOOGLE_CONNECT_HREF = "/auth/google/start?link=1";
