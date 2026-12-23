import { json, requireUser, sameSecret, serve } from "../_shared/http.ts";
import { log, reason } from "../_shared/log.ts";
import { runScan, type ScanDeps } from "../_shared/scan.ts";

const LEASE_SECONDS = 60;
const RENEW_MS = 15_000;
// The platform kills a worker that uses too much processor time. If that happened, the same
// work would kill the next one too, so another try contacts fewer web servers.
const WEB_CHECKS_AFTER_A_STOP = 200;

export interface WorkerDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
  network: Omit<ScanDeps, "report">;
  /** Reads the DNS record. Throws if there is no definite answer. */
  checkProof: (domain: string, token: string) => Promise<boolean>;
  /** Keeps the function alive after the response is sent. */
  background: (task: Promise<void>) => void;
  /** Lets the database scheduler start the worker. Without it, only users can. */
  workerSecret?: string;
  timeLimitMs: number;
  /** The platform stops the worker after this time. */
  lifetimeMs: number;
}

interface Job {
  scan_id: string;
  target_domain: string;
  scan_options: Record<string, boolean>;
  lease_token: string;
  domain_id: string;
  domain_token: string;
}

/**
 * Postgres refuses the whole result if one text has a NUL or half a character in it, and
 * the owner of a scanned server or name server chooses many of these texts.
 */
export function storable<T>(findings: T): T {
  return JSON.parse(JSON.stringify(findings), (_key, value) =>
    // eslint-disable-next-line no-control-regex
    typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").toWellFormed() : value
  );
}

export function createWorker(deps: WorkerDeps) {
  const { client } = deps;

  const call = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error(`${name}: ${error.message}`);
    return data;
  };

  const run = async (job: Job) => {
    const lease = { p_scan_id: job.scan_id, p_lease_token: job.lease_token };
    const started = Date.now();
    const fail = (message: string, retry: boolean) =>
      call("fail_scan", { ...lease, p_message: message, p_retry: retry });

    // Checked again for every scan, so a domain that changed hands is not scanned.
    let proven: boolean;
    try {
      proven = await deps.checkProof(job.target_domain, job.domain_token);
    } catch (error) {
      log("error", "proof.unclear", { scan: job.scan_id, reason: reason(error) });
      await fail("The DNS record that proves ownership could not be read.", true);
      return;
    }
    const { error } = await client
      .from("domains")
      .update({
        last_checked_at: new Date().toISOString(),
        ...(proven ? {} : { verified_at: null }),
      })
      .eq("id", job.domain_id);
    if (error) throw new Error(`domains: ${error.message}`);
    const { data: scan } = await client
      .from("scans")
      .select("attempts")
      .eq("id", job.scan_id)
      .maybeSingle();
    if (!proven) {
      log("info", "proof.missing", { scan: job.scan_id });
      await fail("The DNS record that proves ownership is gone. Verify the domain again.", false);
      return;
    }

    let latest = { p_progress: 0, p_stage: "Starting" };
    const renew = () => call("renew_scan", { ...lease, ...latest, p_lease_seconds: LEASE_SECONDS });
    // Steps that report nothing for a while must not lose the lease.
    const timer = setInterval(() => renew().catch(() => {}), RENEW_MS);
    try {
      const outcome = await runScan(
        job.target_domain,
        job.scan_options,
        {
          ...deps.network,
          report: async (progress, stage) => {
            latest = { p_progress: progress, p_stage: stage };
            // A failed write is not a cancellation. A lost lease is.
            return await renew().catch(() => true);
          },
        },
        deps.timeLimitMs,
        scan?.attempts > 1 ? WEB_CHECKS_AFTER_A_STOP : undefined
      );
      if (outcome.cancelled) {
        log("info", "scan.stopped", { scan: job.scan_id });
        return;
      }
      const saved = await call("complete_scan", {
        ...lease,
        p_findings: storable(outcome.findings),
        p_partial: outcome.partial,
        p_notes: outcome.notes.length ? outcome.notes.join(" ") : null,
      });
      log("info", saved ? "scan.completed" : "scan.stopped", {
        scan: job.scan_id,
        names: outcome.findings.length,
        partial: outcome.partial,
        ms: Date.now() - started,
      });
    } catch (error) {
      log("error", "scan.failed", { scan: job.scan_id, reason: reason(error) });
      await fail("The scan failed and no results were saved.", true);
    } finally {
      clearInterval(timer);
    }
  };

  const work = async () => {
    const started = Date.now();
    // Start a scan only if it can finish before the platform stops this worker.
    // The scheduler starts another worker for what is left.
    while (
      !deps.network.leaving?.aborted &&
      Date.now() - started + deps.timeLimitMs + 10_000 < deps.lifetimeMs
    ) {
      try {
        const [job] = await call("claim_next_scan", { p_lease_seconds: LEASE_SECONDS });
        if (!job) return;
        log("info", "scan.claimed", { scan: job.scan_id });
        await run(job);
      } catch (error) {
        // The lease runs out, and the scan goes back to the queue.
        log("error", "worker.failed", { reason: reason(error) });
        return;
      }
    }
  };

  return serve("POST", async (req) => {
    const secret = req.headers.get("x-worker-secret");
    const isScheduler =
      Boolean(deps.workerSecret) &&
      secret !== null &&
      (await sameSecret(secret, deps.workerSecret!));
    // A user can only wake the worker. What it does comes from the database.
    if (!isScheduler) await requireUser(req, client);
    deps.background(work());
    return json({ accepted: true }, 202);
  });
}
