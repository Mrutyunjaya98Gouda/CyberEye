import assert from "node:assert/strict";
import { runScan, type Finding, type ScanDeps } from "../_shared/scan.ts";
import { readDnsReply, safeGet, type DnsResult } from "../_shared/net.ts";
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
  assert.deepEqual(out.findings.map((f) => f.name).sort(), [
    "api.example.com",
    "example.com",
    "real.example.com",
  ]);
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
  // And the domain itself.
  assert.equal(out.findings.length, 1_001);
  assert.equal(out.partial, true);
  assert.match(out.notes.join(), /801 names were not contacted/);
});

const names = (count: number) => Array.from({ length: count }, (_, i) => `n${i}.example.com`);
const VICTIM = "9.9.9.9";

Deno.test("redirects and changing DNS cannot aim a scan at one address", async () => {
  for (const attack of ["redirect", "second lookup"]) {
    const requests: Record<string, number> = {};
    const looked = new Set<string>();
    let next = 0;
    const own = () => dns(`8.8.${next >> 8}.${next++ & 255}`);
    const out = await runScan(
      "example.com",
      { dnsBruteforce: false },
      deps(
        {},
        {
          // Every name has its own address at first, so the limit for names never applies.
          resolve: (name) => {
            const first = !looked.has(name);
            looked.add(name);
            return Promise.resolve(first ? own() : dns(VICTIM));
          },
          certificateNames: () => Promise.resolve(names(1_500)),
          get: (url, scope, signal, mayContact) =>
            safeGet(url, scope, signal, mayContact, {
              resolve: (name) =>
                Promise.resolve(
                  attack === "redirect" && !name.startsWith("aim") ? own() : dns(VICTIM)
                ),
              request: (ip) => {
                requests[ip] = (requests[ip] ?? 0) + 1;
                const headers = new Headers({ location: "https://aim.example.com/" });
                return Promise.resolve({ status: 302, headers, body: "" });
              },
            }),
        }
      ),
      10_000
    );
    assert.equal(requests[VICTIM], 400, attack);
    if (attack === "second lookup") {
      assert.equal(out.partial, true);
      assert.match(out.notes.join(), /not contacted/);
      // A name that was not checked is not called inactive.
      assert.ok(out.findings.some((f) => f.status === "unknown"));
      assert.ok(out.findings.every((f) => f.status !== "inactive"));
    }
  }
});

Deno.test("a wildcard whose address changes does not turn every guess into a finding", async () => {
  let turn = 0;
  const out = await runScan(
    "example.com",
    {},
    deps(
      {},
      {
        resolve: (name) =>
          Promise.resolve(
            name === "shop.example.com"
              ? readDnsReply({ Status: 0, Answer: [{ type: 5, data: "shops.example.net." }] })
              : dns(`8.8.8.${turn++ % 250}`)
          ),
        certificateNames: () => Promise.resolve(["real.example.com"]),
      }
    ),
    5_000
  );
  assert.deepEqual(out.findings.map((f) => f.name).sort(), [
    "example.com",
    "real.example.com",
    "shop.example.com",
  ]);
  assert.match(out.notes.join(), /addresses change/);
});

Deno.test("guesses are marked as uncertain when the wildcard check fails", async () => {
  const out = await runScan(
    "example.com",
    {},
    deps(
      {},
      {
        resolve: (name) =>
          name.startsWith("random") ? Promise.reject(new Error("down")) : Promise.resolve(none),
      }
    ),
    5_000
  );
  assert.equal(out.partial, true);
  assert.match(out.notes.join(), /may not be real/);
});

Deno.test("checks the domain itself, and its own name is no anomaly", async () => {
  const github = dns("185.199.108.153");
  const out = await runScan(
    "latest-dev.com",
    { ctLogs: false, dnsBruteforce: false },
    deps(
      { "latest-dev.com": github },
      {
        get: () =>
          Promise.resolve({
            status: 404,
            headers: new Headers(),
            body: "There isn't a GitHub Pages site here.",
          }),
      }
    ),
    5_000
  );
  assert.deepEqual(
    out.findings.map((f) => [f.name, f.takeover_type, f.is_anomaly]),
    [["latest-dev.com", "GitHub Pages", false]]
  );
});

Deno.test("a scan that leaves names out is incomplete", async () => {
  const out = await runScan(
    "example.com",
    { httpProbe: false },
    deps({}, { certificateNames: () => Promise.resolve(names(2_500)) }),
    5_000
  );
  assert.equal(out.partial, true);
  assert.match(out.notes.join(), /first 2000/);
});

Deno.test("saves what it has when the platform is about to stop the worker", async () => {
  const leaving = new AbortController();
  let requests = 0;
  const out = await runScan(
    "example.com",
    { dnsBruteforce: false },
    deps(Object.fromEntries(names(300).map((n, i) => [n, dns(`8.8.${i % 5}.8`)])), {
      certificateNames: () => Promise.resolve(names(300)),
      leaving: leaving.signal,
      get: () => {
        if (++requests === 100) leaving.abort();
        return Promise.resolve({ status: 200, headers: new Headers(), body: "" });
      },
    }),
    5_000
  );
  assert.equal(out.findings.length, 300);
  assert.equal(out.partial, true);
  assert.equal(out.cancelled, false);
  assert.ok(requests < 130, `${requests} requests`);
  assert.match(out.notes.join(), /too much work for one worker: 301 of 301 names/);
});

Deno.test("a worker that is already leaving contacts nothing", async () => {
  const contacted: string[] = [];
  const out = await runScan(
    "example.com",
    {},
    deps(
      {},
      {
        leaving: AbortSignal.abort(),
        resolve: (name) => {
          contacted.push(name);
          return Promise.resolve(none);
        },
      }
    ),
    5_000
  );
  assert.deepEqual([contacted, out.partial], [[], true]);
});
