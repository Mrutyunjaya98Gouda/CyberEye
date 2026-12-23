import { json, serve } from "../_shared/http.ts";
import { log } from "../_shared/log.ts";

export const VERSION = "3.0.1";
const LATE_SECONDS = 600;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createHealth(client: any) {
  return serve("GET", async () => {
    const { data, error } = await client.rpc("health_report");
    if (error) {
      log("error", "health.database", { reason: error.message });
      return json({ status: "down", version: VERSION, problems: ["database"] }, 503);
    }
    const problems = [
      // Scans wait, but no worker takes them.
      data.oldest_waiting_seconds > LATE_SECONDS && "queue",
      // Old data is not removed, and stopped scans do not start again.
      (data.maintenance_age_seconds ?? Infinity) > LATE_SECONDS && "maintenance",
    ].filter(Boolean);
    return json({
      status: problems.length ? "degraded" : "ok",
      version: VERSION,
      problems,
      ...data,
    });
  });
}
