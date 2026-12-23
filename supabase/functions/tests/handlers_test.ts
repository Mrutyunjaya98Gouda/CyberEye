// The request handlers, with a stand-in for the database client. The end-to-end
// tests run the same handlers against a real one.
import assert from "node:assert/strict";
import { createAccount } from "../account/handler.ts";
import { createDomains } from "../domains/handler.ts";
import { createHealth } from "../health/handler.ts";
import { createWorker, storable, type WorkerDeps } from "../scan-worker/handler.ts";
import { readKey } from "../_shared/client.ts";
import { readDnsReply } from "../_shared/net.ts";

const ID = "11111111-1111-1111-1111-111111111111";
type Reply = { data?: unknown; error?: { message: string } | null };

function database(
  rpc: Record<string, (args: Record<string, unknown>) => Reply> = {},
  row?: unknown
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    named: (name: string) => calls.filter((c) => c.name === name).map((c) => c.args),
    client: {
      auth: {
        getUser: (token: string) =>
          Promise.resolve(
            token === "good"
              ? { data: { user: { id: "user-a" } }, error: null }
              : { data: { user: null }, error: "bad" }
          ),
        admin: {
          getUserById: () =>
            Promise.resolve({
              data: { user: null },
              error: null,
              ...(rpc.getUserById?.({}) ?? { data: { user: { email: "a@example.com" } } }),
            }),
          deleteUser: (id: string) => {
            calls.push({ name: "deleteUser", args: { id } });
            return Promise.resolve({ error: null, ...rpc.deleteUser?.({ id }) });
          },
        },
      },
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return Promise.resolve({ data: true, error: null, ...rpc[name]?.(args) });
      },
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          update: (args: Record<string, unknown>) => {
            calls.push({ name: `update ${table}`, args });
            return chain;
          },
          maybeSingle: () => Promise.resolve({ data: row ?? null, error: null }),
          then: (done: (r: Reply) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(done),
        };
        return chain;
      },
    },
  };
}

const post = (token: string | null, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Request("http://x/", {
    method: "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

// ---- scan-worker ----

const job = {
  scan_id: ID,
  target_domain: "example.com",
  scan_options: {},
  lease_token: "lease-1",
  domain_id: "domain-1",
  domain_token: "secret-token",
};

function worker(
  over: Partial<WorkerDeps> & {
    rpc?: Record<string, (a: Record<string, unknown>) => Reply>;
    jobs?: number;
    attempts?: number;
  } = {}
) {
  let left = over.jobs ?? 1;
  const db = database(
    {
      claim_next_scan: () => ({ data: left-- > 0 ? [job] : [] }),
      ...over.rpc,
    },
    { attempts: over.attempts ?? 1 }
  );
  let task: Promise<void> = Promise.resolve();
  const contacted: string[] = [];
  const deps: WorkerDeps = {
    client: db.client,
    network: {
      resolve: (name) => {
        contacted.push(name);
        return Promise.resolve(
          readDnsReply(
            name === "www.example.com"
              ? { Status: 0, Answer: [{ type: 1, data: "8.8.8.8" }] }
              : { Status: 3 }
          )
        );
      },
      get: () => Promise.resolve({ status: 200, headers: new Headers(), body: "" }),
      certificateNames: () => Promise.resolve([]),
      isMissing: () => Promise.resolve(false),
      waybackUrls: () => Promise.resolve([]),
      randomLabel: () => "random",
    },
    checkProof: () => Promise.resolve(true),
    background: (t) => {
      task = t;
    },
    timeLimitMs: 5_000,
    lifetimeMs: 60_000,
    ...over,
  };
  const handle = createWorker(deps);
  return { ...db, deps, contacted, call: handle, finished: () => task };
}

Deno.test("a worker starts only for a signed-in user or the scheduler", async () => {
  for (const [request, status] of [
    [post(null), 401],
    [post("public-project-key"), 401],
    [post(null, {}, { "x-worker-secret": "wrong" }), 401],
    [post(null, {}, { "x-worker-secret": "" }), 401],
    [post("good"), 202],
    [post(null, {}, { "x-worker-secret": "right" }), 202],
    [new Request("http://x/"), 405],
  ] as const) {
    const w = worker({ workerSecret: "right" });
    assert.equal((await w.call(request)).status, status);
    await w.finished();
    assert.equal(w.calls.length > 0, status === 202);
  }
  const unset = worker();
  assert.equal((await unset.call(post(null, {}, { "x-worker-secret": "" }))).status, 401);
});

Deno.test("saves the findings of every waiting scan under its lease", async () => {
  const w = worker({ jobs: 2 });
  await w.call(post("good", { domain: "victim.com" }));
  await w.finished();
  const saved = w.named("complete_scan");
  assert.equal(saved.length, 2);
  assert.equal(saved[0].p_lease_token, "lease-1");
  assert.deepEqual(
    (saved[0].p_findings as { name: string }[]).map((f) => f.name),
    ["www.example.com"]
  );
  assert.ok(w.contacted.every((name) => /(^|\.)example\.com$/.test(name)));
});

Deno.test("contacts nothing when the proof of ownership is gone", async () => {
  const w = worker({ checkProof: () => Promise.resolve(false) });
  await w.call(post("good"));
  await w.finished();
  assert.deepEqual(w.contacted, []);
  assert.equal(w.named("update domains")[0].verified_at, null);
  assert.equal(w.named("fail_scan")[0].p_retry, false);
  assert.deepEqual(w.named("complete_scan"), []);
});

Deno.test(
  "tries again later when the proof cannot be read, and keeps the verification",
  async () => {
    const w = worker({ checkProof: () => Promise.reject(new Error("resolver down")) });
    await w.call(post("good"));
    await w.finished();
    assert.deepEqual(w.contacted, []);
    assert.deepEqual(w.named("update domains"), []);
    assert.equal(w.named("fail_scan")[0].p_retry, true);
  }
);

Deno.test("stops when the lease is lost and saves nothing", async () => {
  const w = worker({ rpc: { renew_scan: () => ({ data: false }) } });
  await w.call(post("good"));
  await w.finished();
  assert.deepEqual(w.named("complete_scan"), []);
  assert.deepEqual(w.named("fail_scan"), []);
});

Deno.test("a failed save goes back to the queue", async () => {
  const w = worker({ rpc: { complete_scan: () => ({ error: { message: "disk full" } }) } });
  await w.call(post("good"));
  await w.finished();
  assert.equal(w.named("fail_scan")[0].p_retry, true);
  assert.doesNotMatch(String(w.named("fail_scan")[0].p_message), /disk full/);
});

Deno.test("another try after a stop contacts fewer web servers", async () => {
  for (const [attempts, checked] of [
    [1, 250],
    [2, 200],
  ]) {
    const seen = new Set<string>();
    const w = worker({ attempts });
    const many = Array.from({ length: 250 }, (_, i) => `n${i}.example.com`);
    const { network } = w.deps;
    network.certificateNames = () => Promise.resolve(many);
    network.resolve = (name) =>
      Promise.resolve(
        readDnsReply(
          many.includes(name)
            ? { Status: 0, Answer: [{ type: 1, data: `8.8.8.${many.indexOf(name) % 9}` }] }
            : { Status: 3 }
        )
      );
    network.get = (url) => {
      seen.add(url);
      return Promise.resolve({ status: 200, headers: new Headers(), body: "" });
    };
    await w.call(post("good"));
    await w.finished();
    assert.equal(seen.size, checked);
    const [saved] = w.named("complete_scan");
    assert.equal((saved.p_findings as unknown[]).length, 250);
    assert.equal(saved.p_partial, attempts > 1);
  }
});

Deno.test("takes no more scans when the platform is about to stop it", async () => {
  const w = worker();
  w.deps.network.leaving = AbortSignal.abort();
  await w.call(post("good"));
  await w.finished();
  assert.deepEqual(w.calls, []);
});

Deno.test("takes no scan that it could not finish in time", async () => {
  const w = worker({ timeLimitMs: 5_000, lifetimeMs: 14_000 });
  await w.call(post("good"));
  await w.finished();
  assert.deepEqual(w.named("claim_next_scan"), []);
});

// ---- domains ----

const domainRow = { id: ID, name: "example.com", token: "t" };

Deno.test(
  "adds a domain only for a signed-in user, and only one that a person can own",
  async () => {
    const db = database({ add_domain: () => ({ data: domainRow }) });
    const handle = createDomains({ client: db.client, checkProof: () => Promise.resolve(true) });
    assert.equal((await handle(post(null, { action: "add", name: "example.com" }))).status, 401);
    for (const name of [
      "co.uk",
      "github.io",
      "db.internal",
      "10.0.0.1",
      "localhost",
      "",
      5,
      null,
    ]) {
      assert.equal((await handle(post("good", { action: "add", name }))).status, 400, String(name));
    }
    assert.deepEqual(db.named("add_domain"), []);
    const reply = await handle(post("good", { action: "add", name: "https://Example.com/path" }));
    assert.equal(reply.status, 200);
    assert.deepEqual(db.named("add_domain"), [{ p_user_id: "user-a", p_name: "example.com" }]);
    assert.equal((await handle(post("good", { action: "steal" }))).status, 400);
    assert.equal((await handle(post("good", "not json"))).status, 400);
  }
);

Deno.test("marks a domain as verified only with a proof", async () => {
  for (const [proof, status, verified] of [
    [() => Promise.resolve(true), 200, true],
    [() => Promise.resolve(false), 409, false],
    [() => Promise.reject(new Error("down")), 503, undefined],
  ] as const) {
    const db = database({}, domainRow);
    const handle = createDomains({ client: db.client, checkProof: proof });
    assert.equal((await handle(post("good", { action: "verify", id: ID }))).status, status);
    const [update] = db.named("update domains");
    assert.equal(update && update.verified_at !== null, verified);
  }
});

Deno.test("limits checks and hides domains of other users", async () => {
  const none = createDomains({ client: database().client, checkProof: () => assert.fail() });
  assert.equal((await none(post("good", { action: "verify", id: ID }))).status, 404);
  assert.equal((await none(post("good", { action: "verify", id: "1 or 1=1" }))).status, 400);
  const db = database({ consume_quota: () => ({ data: false }) }, domainRow);
  const busy = createDomains({ client: db.client, checkProof: () => assert.fail() });
  assert.equal((await busy(post("good", { action: "verify", id: ID }))).status, 429);
});

Deno.test("text that the database cannot store does not cost the whole result", () => {
  const found = [{ name: "a", cname_record: "x\u0000y\ud800", ips: ["1\n"], risk: 5, none: null }];
  assert.deepEqual(storable(found), [
    { name: "a", cname_record: "xy\ufffd", ips: ["1"], risk: 5, none: null },
  ]);
});

// ---- account ----

Deno.test("deletes only the caller's own account, and only with the password", async () => {
  const attempt = async (body: unknown, token: string | null = "good", quota = true) => {
    const db = database({ consume_quota: () => ({ data: quota }) });
    const handle = createAccount({
      client: db.client,
      checkPassword: (email, password) =>
        Promise.resolve(email === "a@example.com" && password === "right"),
    });
    return { status: (await handle(post(token, body))).status, deleted: db.named("deleteUser") };
  };
  const good = { action: "delete", password: "right", userId: "user-b" };
  assert.deepEqual(await attempt(good), { status: 200, deleted: [{ id: "user-a" }] });
  for (const [body, token, quota, status] of [
    [good, null, true, 401],
    [{ ...good, password: "wrong" }, "good", true, 403],
    [{ ...good, password: ["right"] }, "good", true, 400],
    [{ password: "right" }, "good", true, 400],
    [good, "good", false, 429],
  ] as const) {
    assert.deepEqual(await attempt(body, token, quota), { status, deleted: [] });
  }
});

Deno.test("a failure while deleting an account is reported and shows no details", async () => {
  const broken = { error: { message: "secret detail" } };
  for (const failing of ["consume_quota", "getUserById", "deleteUser"]) {
    const handle = createAccount({
      client: database({ [failing]: () => broken }).client,
      checkPassword: () => Promise.resolve(true),
    });
    const response = await handle(post("good", { action: "delete", password: "right" }));
    assert.equal(response.status, 500, failing);
    assert.doesNotMatch(await response.text(), /secret detail|deleted/, failing);
  }
});

// ---- health ----

Deno.test("the health reply names what is wrong without details", async () => {
  const report = { waiting: 0, running: 0, oldest_waiting_seconds: 0, maintenance_age_seconds: 20 };
  const ask = async (reply: Reply) => {
    const response = await createHealth(database({ health_report: () => reply }).client)(
      new Request("http://x/")
    );
    return { code: response.status, ...(await response.json()) };
  };
  assert.equal((await ask({ data: report })).status, "ok");
  assert.deepEqual((await ask({ data: { ...report, oldest_waiting_seconds: 601 } })).problems, [
    "queue",
  ]);
  for (const age of [601, null]) {
    const late = await ask({ data: { ...report, maintenance_age_seconds: age } });
    assert.deepEqual([late.status, late.problems], ["degraded", ["maintenance"]]);
  }
  const down = await ask({ error: { message: "password authentication failed for x" } });
  assert.deepEqual([down.code, down.status], [503, "down"]);
  assert.doesNotMatch(JSON.stringify(down), /password/);
});

// ---- keys ----

Deno.test("reads the project's keys in the new and the old format", () => {
  const from = (env: Record<string, string>) => readKey("SECRET", (name) => env[name]);
  assert.equal(
    from({ SUPABASE_SECRET_KEYS: '{"default":"new"}', SUPABASE_SERVICE_ROLE_KEY: "old" }),
    "new"
  );
  assert.equal(from({ SUPABASE_SECRET_KEYS: "broken", SUPABASE_SERVICE_ROLE_KEY: "old" }), "old");
  assert.throws(() => from({}), /not set/);
});

Deno.test("a request that is too large is refused while it arrives", async () => {
  let sent = 0;
  const body = new ReadableStream({
    pull(out) {
      sent += 64 * 1024;
      out.enqueue(new Uint8Array(64 * 1024));
    },
  });
  const handler = createDomains({ client: database().client, checkProof: () => assert.fail() });
  const request = new Request("http://x/", {
    method: "POST",
    headers: { authorization: "Bearer good" },
    body,
  });
  assert.equal((await handler(request)).status, 413);
  assert.ok(sent < 1024 * 1024);
});
