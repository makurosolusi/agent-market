/** Plain names for the bot form fields the assistant reports as changed, and their text for before / after views. */
import { descriptionOf, type BotForm } from "./builder.form.ts";

export const FIELD_LABEL: Record<string, string> = {
  title: "Name", slug: "Slug", icon: "Face", category: "Category", tags: "Tags", does: "What it does", when: "Use it when", notFor: "Not for",
  prompt: "Instructions", tools: "Tools", license: "License", model: "Model", effort: "Effort",
};

/** A field's value as readable text. */
export function fieldText(f: BotForm, key: string): string {
  switch (key) {
    case "tools": return f.tools.map((t) => t.name).join(", ") || "None";
    case "icon": return f.icon.kind === "png" ? "Uploaded image" : `${f.icon.name} (${f.icon.color})`;
    case "description": return descriptionOf(f);
    default: { const v = (f as unknown as Record<string, unknown>)[key]; return typeof v === "string" ? v || "Empty" : "Empty"; }
  }
}
