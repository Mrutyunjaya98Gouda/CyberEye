import { createClient } from "npm:@supabase/supabase-js@2.89.0";
import { resolveDNS, safeGet } from "../_shared/net.ts";
import { certificateNames, waybackUrls } from "../_shared/sources.ts";
import { createHandler } from "./handler.ts";

// Provided by Supabase. See https://supabase.com/docs/guides/functions/background-tasks
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void } | undefined;

const client = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

Deno.serve(
  createHandler({
    client,
    network: {
      resolve: resolveDNS,
      get: (url, signal) => safeGet(url, signal),
      certificateNames,
      waybackUrls,
      randomLabel: () => "ce-" + crypto.randomUUID().slice(0, 13),
    },
    background: (task) => {
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(task);
    },
    // Free projects stop a worker after 150 seconds. Leave time to save results.
    timeLimitMs: Number(Deno.env.get("SCAN_TIME_LIMIT_MS") ?? 110_000),
  })
);
