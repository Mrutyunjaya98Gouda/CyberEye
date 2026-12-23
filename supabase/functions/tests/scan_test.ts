import assert from "node:assert/strict";
import { runScan, type Finding, type ScanDeps } from "../_shared/scan.ts";
import { readDnsReply, type DnsResult } from "../_shared/net.ts";
import type { Database } from "../../../src/integrations/supabase/types.ts";

// Fails to compile if the scanner writes a column that the database types do not have.
type Row = Database["public"]["Tables"]["subdomains"]["Insert"];
const _columns: Record<Exclude<keyof Finding, keyof Row>, never> = {};

const dns = (ip: string): DnsResult => readDnsReply({ Status: 0, Answer: [{ type: 1, data: ip }] });
const none = readDnsReply({ Status: 3 });

function deps(names: Record<string, DnsResult>, over: Partial<ScanDeps> = {}): ScanDeps {
  return {
    resolve: (n) => Promise.resolve(names[n] ?? none),
    get: () =>
      Promise.resolve({ status: 200, headers: new Headers({ server: "nginx" }), body: "" }),
    certificateNames: () => Promise.resolve([]),
    isMissing: () => Promise.resolve(false),
    waybackUrls: () => Promise.resolve([]),
    report: () => Promise.resolve(true),
    randomLabel: () => "random",
    ...over,
  };
}

Deno.test("returns only names that exist", async () => {
  const out = await runScan(
    "example.com",
    {},
    deps(
      { "www.example.com": dns("8.8.8.8"), "x.example.com": dns("8.8.4.4") },
      {
        certificateNames: () =>
          Promise.resolve(["x.example.com", "gone.example.com", "evilexample.com"]),
      }
    ),
    5_000
  );
  assert.deepEqual(out.findings.map((f) => f.name).sort(), ["www.example.com", "x.example.com"]);
  assert.equal(out.partial, false);
  assert.deepEqual([...new Set(out.findings.map((f) => f.status))], ["active"]);
});

Deno.test("a domain with nothing to find gives an empty result, not examples", async () => {
  const out = await runScan("example.com", {}, deps({}), 5_000);
  assert.deepEqual(out.findings, []);
});

Deno.test("guesses that match a wildcard record are left out", async () => {
  const out = await runScan(
    "example.com",
    {},
    deps(
      {},
      {
        resolve: (n) => Promise.resolve(n === "api.example.com" ? dns("9.9.9.9") : dns("8.8.8.8")),
        certificateNames: () => Promise.resolve(["real.example.com"]),
      }
    ),
    5_000
  );
  assert.deepEqual(out.findings.map((f) => f.name).sort(), ["api.example.com", "real.example.com"]);
  assert.match(out.notes.join(), /wildcard/);
});

Deno.test("a private address is reported and not contacted", async () => {
  const contacted: string[] = [];
  const out = await runScan(
    "example.com",
    {},
    deps(
      { "vpn.example.com": dns("10.0.0.1") },
      {
        get: (url) => {
          contacted.push(url);
          return Promise.resolve(null);
        },
      }
    ),
    5_000
  );
  assert.deepEqual(contacted, []);
  assert.equal(out.findings[0].status, "unknown");
  assert.match(out.findings[0].anomaly_reason!, /private address/);
});

Deno.test("a DNS outage is a failure, not an empty scan", async () => {
  await assert.rejects(
    runScan(
      "example.com",
      {},
      deps({}, { resolve: () => Promise.reject(new Error("down")) }),
      5_000
    ),
    /DNS lookups/
  );
});

Deno.test("the time limit keeps what was found and says so", async () => {
  const out = await runScan(
    "example.com",
    {},
    deps(
      { "www.example.com": dns("8.8.8.8") },
      {
        get: (_url, _scope, signal) =>
          new Promise((resolve) => signal!.addEventListener("abort", () => resolve(null))),
      }
    ),
    200
  );
  assert.equal(out.partial, true);
  assert.deepEqual(
    out.findings.map((f) => [f.name, f.status]),
    [["www.example.com", "unknown"]]
  );
  assert.match(out.notes.join(), /time limit/);
});

Deno.test("stops when the owner cancels", async () => {
  const out = await runScan(
    "example.com",
    {},
    deps({}, { report: () => Promise.resolve(false) }),
    5_000
  );
  assert.equal(out.cancelled, true);
});

Deno.test("limits text that the scanned server chooses", async () => {
  const headers = new Headers({ server: "s".repeat(9_000), "x-powered-by": "p".repeat(9_000) });
  const out = await runScan(
    "example.com",
    {},
    deps(
      { "www.example.com": dns("8.8.8.8") },
      { get: () => Promise.resolve({ status: 200, headers, body: "" }) }
    ),
    5_000
  );
  assert.equal(out.findings[0].server!.length, 200);
  assert.equal(out.findings[0].technologies[0].length, 200);
});

Deno.test("reports a name that has only an IPv6 address and does not contact it", async () => {
  const out = await runScan(
    "example.com",
    {},
    deps(
      {
        "www.example.com": readDnsReply(
          { Status: 0 },
          { Status: 0, Answer: [{ type: 28, data: "2001:db8::1" }] }
        ),
      },
      { get: () => assert.fail("contacted") }
    ),
    5_000
  );
  assert.deepEqual(out.findings[0].dns_records.AAAA, ["2001:db8::1"]);
  assert.equal(out.findings[0].status, "unknown");
});

Deno.test("does not flood one address behind many names", async () => {
  let contacted = 0;
  const out = await runScan(
    "example.com",
    { dnsBruteforce: false },
    deps(
      {},
      {
        resolve: () => Promise.resolve(dns("8.8.8.8")),
        certificateNames: () =>
          Promise.resolve(Array.from({ length: 1_000 }, (_, i) => `n${i}.example.com`)),
        get: () => {
          contacted++;
          return Promise.resolve({ status: 200, headers: new Headers(), body: "" });
        },
      }
    ),
    5_000
  );
  assert.equal(contacted, 200);
  assert.equal(out.findings.length, 1_000);
  assert.equal(out.partial, true);
  assert.match(out.notes.join(), /800 names were not contacted/);
});
