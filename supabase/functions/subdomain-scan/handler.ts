import { isValidDomain, normaliseDomain } from "../_shared/addresses.ts";
import {
  corsHeaders,
  errorResponse,
  json,
  readJson,
  RequestError,
  requireUser,
} from "../_shared/http.ts";
import { runScan, summarise, type ScanDeps, type ScanOptions } from "../_shared/scan.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH_SIZE = 100;

const CLAIM_ERRORS: Record<string, [string, number]> = {
  scan_not_found: ["Scan not found.", 404],
  scan_not_pending: ["This scan has already been started.", 409],
  scan_already_running: ["You already have a scan running. Wait for it or stop it first.", 409],
  quota_exceeded: ["You have reached the hourly scan limit. Please try again later.", 429],
};

export interface HandlerDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
  network: Omit<ScanDeps, "report">;
  /** Keeps the function alive after the response is sent. */
  background: (task: Promise<void>) => void;
  timeLimitMs: number;
}

export function readOptions(value: unknown): ScanOptions {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const on = (key: string) => input[key] !== false;
  return {
    ctLogs: on("ctLogs"),
    dnsBruteforce: on("dnsBruteforce"),
    httpProbe: on("httpProbe"),
    techFingerprint: on("techFingerprint"),
    takeoverCheck: on("takeoverCheck"),
  };
}

export function createHandler({ client, network, background, timeLimitMs }: HandlerDeps) {
  const fail = async (scanId: string, message: string) => {
    const { error } = await client
      .from("scans")
      .update({ status: "failed", completed_at: new Date().toISOString(), error_message: message })
      .eq("id", scanId)
      .eq("status", "running");
    if (error) console.error("Could not mark the scan as failed:", error.message);
  };

  const discard = async (scanId: string) => {
    const { error } = await client.from("subdomains").delete().eq("scan_id", scanId);
    if (error) console.error("Could not remove unfinished results:", error.message);
  };

  const work = async (scanId: string, domain: string, options: ScanOptions) => {
    try {
      const outcome = await runScan(
        domain,
        options,
        {
          ...network,
          report: async (progress, stage) => {
            const { data, error } = await client
              .from("scans")
              .update({ progress, stage })
              .eq("id", scanId)
              .eq("status", "running")
              .select("id");
            // A failed write is not a cancellation. No matching row is.
            return Boolean(error) || data.length > 0;
          },
        },
        timeLimitMs
      );
      if (outcome.cancelled) return;

      for (let i = 0; i < outcome.findings.length; i += BATCH_SIZE) {
        const rows = outcome.findings
          .slice(i, i + BATCH_SIZE)
          .map((finding) => ({ scan_id: scanId, ...finding }));
        const { error } = await client.from("subdomains").insert(rows);
        if (error) throw new Error(`Saving results failed: ${error.message}`);
      }

      const { data, error } = await client
        .from("scans")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          progress: 100,
          stage: "Done",
          is_partial: outcome.partial,
          error_message: outcome.notes.length ? outcome.notes.join(" ") : null,
          ...summarise(outcome.findings),
        })
        .eq("id", scanId)
        .eq("status", "running")
        .select("id");
      if (error) throw new Error(`Finishing the scan failed: ${error.message}`);
      // The owner stopped the scan while the results were being saved.
      if (data.length === 0) await discard(scanId);
    } catch (error) {
      console.error("Scan failed:", error instanceof Error ? error.message : error);
      await discard(scanId);
      await fail(scanId, "The scan failed. No results were saved. Please try again.");
    }
  };

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    try {
      if (req.method !== "POST") throw new RequestError("Use POST.", 405);
      const userId = await requireUser(req, client);
      const body = await readJson(req);
      const scanId = body.scanId;
      if (typeof scanId !== "string" || !UUID.test(scanId)) {
        throw new RequestError("A valid scan ID is required.", 400);
      }

      const { data: target, error } = await client.rpc("claim_scan", {
        p_scan_id: scanId,
        p_user_id: userId,
      });
      if (error) {
        const known = CLAIM_ERRORS[error.message];
        if (known) throw new RequestError(...known);
        throw new Error(`claim_scan: ${error.message}`);
      }

      // The stored domain is used, never one from the request.
      const domain = normaliseDomain(target);
      const check = isValidDomain(domain);
      if (!check.valid) {
        await fail(scanId, check.error!);
        throw new RequestError(check.error!, 400);
      }

      background(work(scanId, domain, readOptions(body.options)));
      return json({ scanId, status: "running" }, 202);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
