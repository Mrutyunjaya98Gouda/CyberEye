// Server headers, and so technology names, are chosen by the scanned site.
// Every export must treat them as hostile text.

const HTML: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML[c]);
}

/** Quotes a CSV cell and stops a spreadsheet from running it as a formula. */
export function csvCell(value: string | null | undefined): string {
  let text = value ?? "";
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Makes text safe inside a Markdown table cell or list item. */
export function escapeMarkdown(text: string): string {
  return escapeHtml(text.replace(/[\r\n]+/g, " ")).replace(/[\\`*_[\]|!]/g, "\\$&");
}
