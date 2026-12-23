/** Writes one line of JSON. Never pass tokens, passwords or email addresses. */
export function log(level: "info" | "error", event: string, fields: Record<string, unknown> = {}) {
  console[level](JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }));
}

export const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
