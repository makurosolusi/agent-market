/** Build-assistant settings kept in the settings table (edited in /dev › Flags by a super admin); invalid stored values fall back to the default. */
import type { Database } from "bun:sqlite";
import { getSetting } from "./settings.store.ts";

export interface AssistantSettings {
  /** AI messages one user may send per UTC day. */
  dailyMessagesPerUser: number;
  /** A bot built inside a division chat needs approval before the division can publish; meaningful only while market review is on (phase 2). */
  divisionBotsNeedApproval: boolean;
  /** Declines in one UTC day after which the user's assistant is paused until the next day. */
  declinesBeforeBlock: number;
}
export type AssistantKey = keyof AssistantSettings;

export const ASSISTANT_DEFAULTS: AssistantSettings = { dailyMessagesPerUser: 60, divisionBotsNeedApproval: true, declinesBeforeBlock: 5 };
/** Inclusive bounds of the integer settings. */
export const ASSISTANT_LIMITS = { dailyMessagesPerUser: [1, 10_000], declinesBeforeBlock: [1, 100] } as const;
export const ASSISTANT_KEYS = Object.keys(ASSISTANT_DEFAULTS) as AssistantKey[];
export const assistantStoreKey = (k: AssistantKey): string => `assistant.${k}`;

const int = (k: "dailyMessagesPerUser" | "declinesBeforeBlock", v: unknown): number | null => {
  const [lo, hi] = ASSISTANT_LIMITS[k];
  const n = typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

/** The current settings; unset or unreadable values use the defaults. */
export function readAssistantSettings(db: Database): AssistantSettings {
  const raw = (k: AssistantKey) => getSetting(db, assistantStoreKey(k));
  const approval = raw("divisionBotsNeedApproval");
  return {
    dailyMessagesPerUser: int("dailyMessagesPerUser", raw("dailyMessagesPerUser")) ?? ASSISTANT_DEFAULTS.dailyMessagesPerUser,
    declinesBeforeBlock: int("declinesBeforeBlock", raw("declinesBeforeBlock")) ?? ASSISTANT_DEFAULTS.declinesBeforeBlock,
    divisionBotsNeedApproval: approval === null ? ASSISTANT_DEFAULTS.divisionBotsNeedApproval : approval === "on",
  };
}

/** Keys with a stored value (the others show "default"). */
export const assistantOverrides = (db: Database): AssistantKey[] => ASSISTANT_KEYS.filter((k) => getSetting(db, assistantStoreKey(k)) !== null);

export type AssistantPatch = { ok: true; values: Record<string, string> } | { ok: false; field: string; message: string };

/** Validates `{key: value}` from the /dev page into store entries; unknown keys and out-of-range numbers are rejected naming the field. */
export function parseAssistantPatch(raw: unknown): AssistantPatch {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, field: "settings", message: "settings must be an object" };
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(ASSISTANT_KEYS as string[]).includes(k)) return { ok: false, field: k, message: `unknown assistant setting ${k}` };
    if (k === "divisionBotsNeedApproval") {
      if (typeof v !== "boolean") return { ok: false, field: k, message: `${k} must be true or false` };
      values[assistantStoreKey(k)] = v ? "on" : "off";
      continue;
    }
    const n = int(k as "dailyMessagesPerUser", v);
    if (n === null) return { ok: false, field: k, message: `${k} must be a whole number from ${ASSISTANT_LIMITS[k as "dailyMessagesPerUser"].join(" to ")}` };
    values[assistantStoreKey(k as AssistantKey)] = String(n);
  }
  return { ok: true, values };
}
