import { serviceClient } from "../_shared/client.ts";
import { checkProof, isMissing, resolveDNS, safeGet } from "../_shared/net.ts";
import { certificateNames, waybackUrls } from "../_shared/sources.ts";
import { createWorker } from "./handler.ts";

// Provided by Supabase. See https://supabase.com/docs/guides/functions/background-tasks
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void } | undefined;

// Supabase sends this shortly before it stops a worker, for example for its processor time.
const leaving = new AbortController();
addEventListener("beforeunload", () => leaving.abort());

Deno.serve(
  createWorker({
    client: serviceClient(),
    network: {
      resolve: (name, signal) => resolveDNS(name, signal),
      get: safeGet,
      isMissing: (name, signal) => isMissing(name, signal),
      certificateNames,
      waybackUrls,
      randomLabel: () => "ce-" + crypto.randomUUID().slice(0, 13),
      leaving: leaving.signal,
    },
    checkProof: (domain, token) => checkProof(domain, token),
    background: (task) => {
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(task);
    },
    workerSecret: Deno.env.get("WORKER_SECRET"),
    // Free projects stop a worker after 150 seconds. Paid ones after 400.
    timeLimitMs: Number(Deno.env.get("SCAN_TIME_LIMIT_MS") ?? 110_000),
    lifetimeMs: Number(Deno.env.get("WORKER_LIFETIME_MS") ?? 145_000),
  })
);
