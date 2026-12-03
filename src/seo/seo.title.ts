/** Page title template shared by the server (injected head) and the web client (`document.title` on navigation). */
export const TITLE_SEPARATOR = " · ";

/** "Page · Site"; the bare site name for the home page (empty `page`). */
export const pageTitle = (page: string, site: string): string => (page ? `${page}${TITLE_SEPARATOR}${site}` : site);

/** Single-line text of at most `max` characters, cut on a word boundary with an ellipsis (meta descriptions: ~160). */
export function clip(text: string, max: number): string {
  const t = text.replace(/[\p{Cc}\s]+/gu, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).trimEnd()}…`;
}
