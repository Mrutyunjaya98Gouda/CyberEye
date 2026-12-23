import assert from "node:assert/strict";
import { isMissing, readDnsReply } from "../_shared/net.ts";
import { runScan } from "../_shared/scan.ts";
import { detectTakeover } from "../_shared/takeover.ts";

const alias = (...hops: string[]) => ({ chain: hops, dangling: false, ips: [] as string[] });
const nowhere = (...hops: string[]) => ({ chain: hops, dangling: true, ips: [] as string[] });
const page = (body: string, headers: Record<string, string> = {}) => ({
  body,
  headers: new Headers(headers),
});
const GITHUB = "<p>There isn't a GitHub Pages site here.</p>";

Deno.test("an unclaimed page is a risk only behind an alias to that service", () => {
  const hit = detectTakeover(alias("me.github.io"), page(GITHUB));
  assert.equal(hit.vulnerable, true);
  assert.equal(hit.service, "GitHub Pages");
  assert.match(hit.evidence!, /me\.github\.io.*There isn't a GitHub Pages site here/);

  for (const [dns, body] of [
    [alias("me.github.io"), "<h1>My site</h1>"], // claimed
    [alias(), GITHUB], // a page that quotes the text
    [alias("host.example.net"), GITHUB], // another service
    [alias("github.io.example.net"), GITHUB], // looks like the service
    [alias("evilgithub.io"), GITHUB],
  ] as const) {
    assert.deepEqual(detectTakeover(dns, page(body)), {
      vulnerable: false,
      service: null,
      evidence: null,
    });
  }
  assert.equal(detectTakeover(alias("me.github.io"), null).vulnerable, false);
});

Deno.test("a bare domain can lead to a service by address", () => {
  const at = (ip: string) => ({ chain: [], dangling: false, ips: [ip] });
  const hit = detectTakeover(at("185.199.108.153"), page(GITHUB));
  assert.equal(hit.service, "GitHub Pages");
  assert.match(hit.evidence!, /address 185\.199\.108\.153 belongs to the service/);
  assert.equal(detectTakeover(at("8.8.8.8"), page(GITHUB)).vulnerable, false);
});

Deno.test("customers of some services use the name of the service itself", () => {
  const dns = alias("hatenablog.com");
  assert.equal(detectTakeover(dns, page("404 Blog is not found")).service, "Hatena Blog");
});

Deno.test("every alias on the way counts, not only the first", () => {
  const dns = alias("pages.example.net", "me.github.io");
  assert.equal(detectTakeover(dns, page(GITHUB)).service, "GitHub Pages");
});

Deno.test("a header can be the sign", () => {
  const dns = alias("blog.ghost.io");
  const found = detectTakeover(dns, page("", { location: "https://offline.ghost.org/" }));
  assert.equal(found.service, "Ghost");
  assert.equal(detectTakeover(dns, page("", { location: "https://x.test/" })).vulnerable, false);
});

Deno.test("an alias that leads nowhere is a risk only where the name is free to take", () => {
  const azure = detectTakeover(nowhere("a.trafficmanager.net", "b.azurewebsites.net"), null);
  assert.equal(azure.service, "Azure");
  assert.match(azure.evidence!, /b\.azurewebsites\.net, which does not exist/);

  const own = detectTakeover(nowhere("old.example.net"), null);
  assert.equal(own.vulnerable, false);
  assert.match(own.evidence!, /Remove the record/);

  const expired = detectTakeover(nowhere("www.lapsed.test"), null, "lapsed.test");
  assert.equal(expired.service, "Unregistered domain");
  assert.match(expired.evidence!, /lapsed\.test does not exist/);
});

Deno.test("a domain counts as missing only if both resolvers say so", async () => {
  const say = (...status: number[]) => {
    const replies = [...status];
    return () => Promise.resolve({ Status: replies.shift() });
  };
  assert.equal(await isMissing("lapsed.test", undefined, say(3, 3)), true);
  assert.equal(await isMissing("lapsed.test", undefined, say(3, 0)), false);
  assert.equal(await isMissing("lapsed.test", undefined, say(3, 2)), false);
});

Deno.test(
  "a scan reports the domain at the end of a broken alias, and contacts nobody",
  async () => {
    const asked: string[] = [];
    const broken = (target: string) =>
      readDnsReply({ Status: 3, Answer: [{ type: 5, data: `${target}.` }] });
    const names: Record<string, ReturnType<typeof broken>> = {
      "www.example.com": broken("shop.lapsed.co.uk"),
      "api.example.com": broken("gone.example.com"),
    };
    const run = (missing: () => Promise<boolean>) =>
      runScan(
        "example.com",
        {},
        {
          resolve: (n) => Promise.resolve(names[n] ?? readDnsReply({ Status: 3 })),
          get: () => assert.fail("nothing to contact"),
          isMissing: (name) => {
            asked.push(name);
            return missing();
          },
          certificateNames: () => Promise.resolve([]),
          waybackUrls: () => Promise.resolve([]),
          report: () => Promise.resolve(true),
          randomLabel: () => "random",
        },
        5_000
      );
    const { findings } = await run(() => Promise.resolve(true));
    assert.deepEqual(asked, ["lapsed.co.uk"]); // the scanned domain itself is not asked about
    const byName = Object.fromEntries(findings.map((f) => [f.name, f]));
    assert.equal(byName["www.example.com"].takeover_type, "Unregistered domain");
    assert.equal(byName["api.example.com"].takeover_vulnerable, false);

    const failed = await run(() => Promise.reject(new Error("timeout")));
    assert.equal(
      failed.findings.some((f) => f.takeover_vulnerable),
      false
    );
  }
);
