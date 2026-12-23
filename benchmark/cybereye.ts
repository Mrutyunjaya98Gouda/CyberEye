// Runs a scan with the code that ships, and prints the names with a takeover risk.
import { isMissing, resolveDNS, safeGet } from "../supabase/functions/_shared/net.ts";
import { runScan } from "../supabase/functions/_shared/scan.ts";
import { certificateNames, waybackUrls } from "../supabase/functions/_shared/sources.ts";

const outcome = await runScan(
  "bench.test",
  {},
  {
    resolve: resolveDNS,
    get: safeGet,
    isMissing,
    certificateNames,
    waybackUrls,
    report: () => Promise.resolve(true),
    randomLabel: () => "ce-" + crypto.randomUUID().slice(0, 13),
  },
  110_000
);
console.error(outcome.notes.join(" "));
for (const f of outcome.findings) if (f.takeover_vulnerable) console.log(f.name);
