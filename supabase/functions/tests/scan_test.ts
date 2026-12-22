import assert from "node:assert/strict";
import { runScan, summarise, type Finding, type ScanDeps } from "../_shared/scan.ts";
import { createHandler } from "../subdomain-scan/handler.ts";
import { readDnsAnswers, type DnsResult } from "../_shared/net.ts";
import type { Database } from "../../../src/integrations/supabase/types.ts";

// Fails to compile if the scanner writes a column that the database types do not have.
type Row = Database["public"]["Tables"]["subdomains"]["Insert"];
const _columns: Record<Exclude<keyof Finding, keyof Row>, never> = {};

const dns = (ip: string): DnsResult => readDnsAnswers([{ type: 1, data: ip }]);
const none = readDnsAnswers([]);

function deps(names: Record<string, DnsResult>, over: Partial<ScanDeps> = {}): ScanDeps {
  return {
    resolve: (n) => Promise.resolve(names[n] ?? none),
    get: () =>
      Promise.resolve({ status: 200, headers: new Headers({ server: "nginx" }), body: "" }),
    certificateNames: () => Promise.resolve([]),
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
  assert.equal(summarise(out.findings).active_subdomains, 2);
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
        get: (_url, signal) =>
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

// ---- Request handling, with a stand-in for the database client ----

const SCAN = "11111111-1111-1111-1111-111111111111";

function server(
  over: { claimError?: string; insertError?: string; domain?: string; stopped?: boolean } = {}
) {
  const log: { table?: string; op: string; value?: unknown }[] = [];
  const client = {
    auth: {
      getUser: (token: string) =>
        Promise.resolve(
          token === "good"
            ? { data: { user: { id: "user-a" } }, error: null }
            : { data: { user: null }, error: "bad" }
        ),
    },
    rpc: (name: string, args: unknown) => {
      log.push({ op: name, value: args });
      return Promise.resolve(
        over.claimError
          ? { data: null, error: { message: over.claimError } }
          : { data: over.domain ?? "example.com", error: null }
      );
    },
    from: (table: string) => {
      const query = (op: string, value?: unknown) => {
        log.push({ table, op, value });
        const result =
          op === "insert" && over.insertError
            ? { data: null, error: { message: over.insertError } }
            : {
                // A stopped scan is no longer running, so finishing it matches no row.
                data:
                  over.stopped && (value as { status?: string })?.status === "completed"
                    ? []
                    : [{ id: SCAN }],
                error: null,
              };
        const chain = {
          eq: () => chain,
          select: () => chain,
          then: (f: (r: unknown) => unknown) => Promise.resolve(result).then(f),
        };
        return chain;
      };
      return {
        update: (v: unknown) => query("update", v),
        insert: (v: unknown) => query("insert", v),
        delete: () => query("delete"),
      };
    },
  };
  let task: Promise<void> = Promise.resolve();
  const { report: _, ...network } = deps({ "www.example.com": dns("8.8.8.8") });
  const handle = createHandler({
    client,
    network,
    background: (t) => {
      task = t;
    },
    timeLimitMs: 5_000,
  });
  const call = (token: string | null, body: unknown) =>
    handle(
      new Request("http://x/", {
        method: "POST",
        headers: token ? { authorization: `Bearer ${token}` } : {},
        body: typeof body === "string" ? body : JSON.stringify(body),
      })
    );
  return { call, log, finished: () => task };
}

const finalStatus = (log: { table?: string; op: string; value?: unknown }[]) =>
  log
    .filter((l) => l.table === "scans" && (l.value as { status?: string })?.status)
    .map((l) => (l.value as { status: string }).status);

Deno.test("refuses calls without a signed-in user before touching the database", async () => {
  for (const token of [null, "public-project-key"]) {
    const s = server();
    assert.equal((await s.call(token, { scanId: SCAN })).status, 401);
    assert.deepEqual(s.log, []);
  }
});

Deno.test("refuses bad input", async () => {
  const s = server();
  assert.equal((await s.call("good", "{")).status, 400);
  assert.equal((await s.call("good", { scanId: "1" })).status, 400);
});

Deno.test("explains why a scan cannot start, and hides unexpected errors", async () => {
  for (const [error, status] of [
    ["scan_not_found", 404],
    ["scan_not_pending", 409],
    ["scan_already_running", 409],
    ["quota_exceeded", 429],
  ] as const) {
    assert.equal(
      (await server({ claimError: error }).call("good", { scanId: SCAN })).status,
      status
    );
  }
  const response = await server({ claimError: "relation secret_table is broken" }).call("good", {
    scanId: SCAN,
  });
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /secret_table/);
});

Deno.test("uses the stored domain and saves the findings", async () => {
  const s = server();
  const response = await s.call("good", { scanId: SCAN, domain: "victim.com" });
  assert.equal(response.status, 202);
  await s.finished();
  const rows = s.log.find((l) => l.table === "subdomains" && l.op === "insert")!.value as {
    name: string;
    scan_id: string;
  }[];
  assert.deepEqual(
    rows.map((r) => [r.name, r.scan_id]),
    [["www.example.com", SCAN]]
  );
  assert.deepEqual(finalStatus(s.log), ["completed"]);
});

Deno.test("a failed save marks the scan as failed and never as completed", async () => {
  const s = server({ insertError: "column does not exist" });
  await s.call("good", { scanId: SCAN });
  await s.finished();
  assert.deepEqual(finalStatus(s.log), ["failed"]);
});

Deno.test("refuses a stored internal domain", async () => {
  const s = server({ domain: "db.internal" });
  assert.equal((await s.call("good", { scanId: SCAN })).status, 400);
  assert.deepEqual(finalStatus(s.log), ["failed"]);
});

Deno.test("a scan stopped while results are saved keeps none of them", async () => {
  const s = server({ stopped: true });
  await s.call("good", { scanId: SCAN });
  await s.finished();
  assert.deepEqual(
    s.log.filter((l) => l.table === "subdomains").map((l) => l.op),
    ["insert", "delete"]
  );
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
