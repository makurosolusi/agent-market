import { useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

/** localStorage key; index.html's pre-paint script reads the same key. */
export const THEME_STORAGE_KEY = "am-theme";
export type ThemeChoice = "system" | "light" | "dark";

const OPTIONS = [
  { value: "system", label: "System theme", Icon: Monitor },
  { value: "light", label: "Light theme", Icon: Sun },
  { value: "dark", label: "Dark theme", Icon: Moon },
] as const;

/** Stored theme choice; "system" when unset, invalid, or storage is unavailable. */
export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system"; // Storage blocked (private mode): follow the OS theme.
  }
}

/** Applies a choice to <html data-theme> (absent = follow OS) and persists it when storage allows. */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  try {
    if (choice === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Storage blocked: the choice applies for this page view only.
  }
}

/** Next choice in the single-button cycle: system, light, dark. */
export function nextTheme(c: ThemeChoice): ThemeChoice {
  return OPTIONS[(OPTIONS.findIndex((o) => o.value === c) + 1) % OPTIONS.length]!.value;
}

/** One cycle button (44 px tap target) for system / light / dark. */
export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  const current = OPTIONS.find((o) => o.value === choice)!;
  return (
    <button
      type="button"
      aria-label={`Theme: ${current.label}. Activate to change`}
      title={current.label}
      onClick={() => { const n = nextTheme(choice); applyTheme(n); setChoice(n); }}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border text-muted-foreground hover:text-foreground"
    >
      <current.Icon aria-hidden className="size-4" />
    </button>
  );
}
