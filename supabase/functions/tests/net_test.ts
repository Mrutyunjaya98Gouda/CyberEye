import assert from "node:assert/strict";
import {
  parseResponse,
  readDnsReply,
  redirectTarget,
  requestAddress,
  safeGet,
  type DnsResult,
} from "../_shared/net.ts";
import type { HttpResult } from "../_shared/detection.ts";

const dns = (...ips: string[]): DnsResult =>
  readDnsReply({ Status: 0, Answer: ips.map((data) => ({ type: 1, data })) });
const reply = (status: number, location?: string): HttpResult => ({
  status,
  headers: new Headers(location ? { location } : {}),
  body: "",
});

function network(names: Record<string, DnsResult>, pages: Record<string, HttpResult>) {
  const contacted: string[] = [];
  return {
    contacted,
    deps: {
      resolve: (name: string) => Promise.resolve(names[name] ?? dns()),
      request: (ip: string, url: URL) => {
        contacted.push(`${ip} ${url.href}`);
        return Promise.resolve(pages[url.href] ?? null);
      },
    },
  };
}

Deno.test("separates private addresses and keeps the first CNAME", () => {
  const result = readDnsReply({
    Status: 0,
    Answer: [
      { type: 5, data: "a.Hosting.net." },
      { type: 5, data: "b.hosting.net." },
      { type: 1, data: "8.8.8.8" },
      { type: 1, data: "10.0.0.5" },
    ],
  });
  assert.deepEqual(result, {
    exists: true,
    ips: ["8.8.8.8"],
    privateIps: ["10.0.0.5"],
    ipv6: [],
    cname: "a.hosting.net",
    chain: ["a.hosting.net", "b.hosting.net"],
    dangling: false,
  });
});

Deno.test(
  "never contacts a name with a private address, even behind a CNAME or beside a public one",
  async () => {
    const { contacted, deps } = network(
      {
        "in.example.com": { ...dns("10.0.0.5"), cname: "x.net" },
        "mix.example.com": dns("8.8.8.8", "127.0.0.1"),
      },
      {}
    );
    assert.equal(
      await safeGet("https://in.example.com/", "example.com", undefined, undefined, deps),
      null
    );
    assert.equal(
      await safeGet("https://mix.example.com/", "example.com", undefined, undefined, deps),
      null
    );
    assert.deepEqual(contacted, []);
  }
);

Deno.test("checks every redirect", async () => {
  const { contacted, deps } = network(
    {
      "a.example.com": dns("8.8.8.8"),
      "b.example.com": dns("9.9.9.9"),
      "c.example.com": dns("169.254.169.254"),
    },
    {
      "https://a.example.com/": reply(302, "https://b.example.com/next"),
      "https://b.example.com/next": reply(301, "http://c.example.com/latest/meta-data"),
    }
  );
  const result = await safeGet("https://a.example.com/", "example.com", undefined, undefined, deps);
  assert.equal(result?.status, 302);
  assert.deepEqual(contacted, [
    "8.8.8.8 https://a.example.com/",
    "9.9.9.9 https://b.example.com/next",
  ]);
});

Deno.test("stops at a redirect loop", async () => {
  const { contacted, deps } = network(
    { "a.example.com": dns("8.8.8.8") },
    { "https://a.example.com/": reply(302, "/") }
  );
  assert.equal(
    (await safeGet("https://a.example.com/", "example.com", undefined, undefined, deps))?.status,
    302
  );
  assert.equal(contacted.length, 4);
});

Deno.test("refuses redirects to addresses, ports, credentials and other schemes", () => {
  const from = new URL("https://a.example.com/");
  for (const bad of [
    "https://victim.net/",
    "https://evilexample.com/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://[::1]/",
    "https://b.example.com:8443/",
    "https://u:p@b.example.com/",
    "file:///etc/passwd",
    "http://db.internal/",
    "http://%",
  ]) {
    assert.equal(redirectTarget(bad, from, "example.com"), null, bad);
  }
  assert.equal(redirectTarget("/login", from, "example.com")?.href, "https://a.example.com/login");
});

Deno.test("reads a response and ignores broken ones", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  const result = parseResponse(
    bytes("HTTP/1.1 404 Not Found\r\nServer: x\r\nbad line\r\n\r\ncafé")
  );
  assert.equal(result?.status, 404);
  assert.equal(result?.headers.get("server"), "x");
  assert.equal(result?.body, "café");
  assert.equal(parseResponse(bytes("SSH-2.0-OpenSSH\r\n\r\n")), null);
  assert.equal(parseResponse(bytes("HTTP/1.1 200 OK\r\nno end")), null);
});

Deno.test("sends a real request to the given address with the right host name", async () => {
  let seen = "";
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, (req) => {
    seen = `${req.method} ${req.headers.get("host")} ${new URL(req.url).pathname}`;
    return new Response("x".repeat(200_000), { headers: { server: "test" } });
  });
  try {
    const result = await requestAddress(
      "127.0.0.1",
      new URL("http://www.example.com/p"),
      AbortSignal.timeout(3_000),
      server.addr.port
    );
    assert.equal(seen, "GET www.example.com /p");
    assert.equal(result?.status, 200);
    assert.equal(result?.headers.get("server"), "test");
    assert.equal(result!.body.length, 16 * 1024);
  } finally {
    await server.shutdown();
  }
});

Deno.test("gives up on a server that never answers", async () => {
  const listener = Deno.listen({ port: 0, hostname: "127.0.0.1" });
  const accepted = listener.accept();
  const started = Date.now();
  await assert.rejects(
    requestAddress(
      "127.0.0.1",
      new URL("http://a.example.com/"),
      AbortSignal.timeout(300),
      listener.addr.port
    )
  );
  assert.ok(Date.now() - started < 2_000);
  (await accepted).close();
  listener.close();
});

Deno.test("gives up on a connection attempt that the runtime cannot abort", async () => {
  const connect = Deno.connect;
  // Stands in for an address that silently drops packets.
  Deno.connect = (() => new Promise(() => {})) as unknown as typeof Deno.connect;
  try {
    const url = new URL("http://a.example.com/");
    const outcome = await Promise.race([
      requestAddress("127.0.0.1", url, AbortSignal.timeout(100), 80).catch(() => "gave up"),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 1_000)),
    ]);
    assert.equal(outcome, "gave up");
  } finally {
    Deno.connect = connect;
  }
});

Deno.test("a resolver error is a failure, and a missing name is not", () => {
  assert.throws(() => readDnsReply({ Status: 2 }), /status 2/);
  assert.throws(() => readDnsReply({}));
  assert.equal(readDnsReply({ Status: 3 }).exists, false);
  assert.deepEqual(readDnsReply({ Status: 0, Answer: [{ type: 1, data: "8.8.8.8" }] }).ips, [
    "8.8.8.8",
  ]);
});

Deno.test("keeps only a few of very many addresses, and never forgets a private one", () => {
  const Answer = Array.from({ length: 4_000 }, (_, i) => ({
    type: 1,
    data: `8.${i >> 16}.${(i >> 8) & 255}.${i & 255}`,
  }));
  Answer.push({ type: 1, data: "10.0.0.5" });
  const ipv6 = Answer.map((_, i) => ({ type: 28, data: `2001:db8::${i.toString(16)}` }));
  const result = readDnsReply({ Status: 0, Answer }, { Status: 0, Answer: ipv6 });
  assert.equal(result.ips.length, 20);
  assert.equal(result.ipv6.length, 20);
  assert.deepEqual(result.privateIps, ["10.0.0.5"]);
});
