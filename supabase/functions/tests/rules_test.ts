import assert from "node:assert/strict";
import { reason } from "../_shared/log.ts";
import {
  isPublicIPv4,
  isSubdomainOf,
  isValidDomain,
  normaliseDomain,
} from "../_shared/addresses.ts";
import { parseAnalysis } from "../_shared/analysis.ts";
import {
  calculateRiskScore,
  detectAnomaly,
  detectCloudProvider,
  detectTechnologies,
  type RiskInput,
} from "../_shared/detection.ts";
import { parseCertificateNames } from "../_shared/sources.ts";

Deno.test("accepts public domain names", () => {
  for (const d of [
    "example.com",
    "deep.sub.example.com",
    "example.co.uk",
    "123domain.com",
    "xn--nxasmq5b.com",
    "a.xn--p1ai",
  ]) {
    assert.equal(isValidDomain(d).valid, true, d);
  }
});

Deno.test("refuses addresses, internal names and malformed input", () => {
  const bad = [
    "",
    "example",
    "-example.com",
    "example-.com",
    "a..com",
    "exa mple.com",
    "example.com/path",
    "example.com:8080",
    "192.168.1.1",
    "169.254.169.254",
    "::1",
    "printer.local",
    "db.internal",
    "x.localhost",
    "1.0.0.127.in-addr.arpa",
    "metadata.google.internal",
    "a.metadata.azure.com",
    "user@example.com",
    "example.com\r\nX: y",
    "a".repeat(64) + ".com",
    "a.".repeat(130) + "com",
  ];
  for (const d of bad) assert.equal(isValidDomain(d).valid, false, JSON.stringify(d));
});

Deno.test("refuses a broken international name, which would end a whole scan", () => {
  assert.equal(isValidDomain("xn--xn--example.com").valid, false);
  assert.equal(isValidDomain("xn--mnchen-3ya.example").valid, true);
});

Deno.test("normalises what people paste", () => {
  assert.equal(normaliseDomain(" HTTPS://Example.COM/a?b "), "example.com");
  assert.equal(normaliseDomain("example.com."), "example.com");
});

Deno.test("only true subdomains belong to a domain", () => {
  assert.equal(isSubdomainOf("www.example.com", "example.com"), true);
  assert.equal(isSubdomainOf("evilexample.com", "example.com"), false);
  assert.equal(isSubdomainOf("example.com", "example.com"), false);
});

Deno.test("tells public addresses from every special block", () => {
  for (const ip of [
    "8.8.8.8",
    "1.1.1.1",
    "172.15.0.1",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "192.167.1.1",
    "223.255.255.255",
  ]) {
    assert.equal(isPublicIPv4(ip), true, ip);
  }
  for (const ip of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.0.1",
    "198.18.0.1",
    "198.19.255.255",
    "224.0.0.1",
    "239.1.1.1",
    "255.255.255.255",
    "010.0.0.1",
    "256.1.1.1",
    "1.2.3",
    "::1",
    "::ffff:127.0.0.1",
    "",
  ]) {
    assert.equal(isPublicIPv4(ip), false, ip);
  }
});

Deno.test("flags names of non-public systems, but not because of the domain itself", () => {
  for (const n of ["backup", "OLD-site", "staging", "dev-api", "admin"]) {
    assert.equal(detectAnomaly(`${n}.example.com`, "example.com").isAnomaly, true, n);
  }
  assert.equal(detectAnomaly("www.example.com", "example.com").isAnomaly, false);
  assert.equal(detectAnomaly("www.latest.com", "latest.com").isAnomaly, false);
});

Deno.test("recognises cloud providers from the CNAME", () => {
  assert.equal(detectCloudProvider("a.example.com", "x.azurewebsites.net"), "azure");
  assert.equal(detectCloudProvider("a.example.com", "my-app.herokuapp.com"), "heroku");
  assert.equal(detectCloudProvider("a.example.com", null), null);
});

Deno.test("reads technologies from headers and cookies", () => {
  const headers = new Headers({
    server: "nginx/1.25",
    "x-vercel-id": "1",
    "set-cookie": "PHPSESSID=1",
  });
  assert.deepEqual(detectTechnologies(headers).sort(), ["Nginx", "PHP", "Vercel"]);
});

Deno.test("scores add up and stay within 0 to 100", () => {
  const none: RiskInput = {
    isAnomaly: false,
    takeoverVulnerable: false,
    resolvesToPrivate: false,
    httpStatus: null,
    httpsStatus: null,
    cloudProvider: null,
    server: null,
    technologies: [],
  };
  assert.equal(calculateRiskScore(none), 0);
  assert.equal(calculateRiskScore({ ...none, httpStatus: 200 }), 20);
  assert.equal(calculateRiskScore({ ...none, httpsStatus: 200 }), 5);
  assert.equal(
    calculateRiskScore({
      isAnomaly: true,
      takeoverVulnerable: true,
      resolvesToPrivate: true,
      httpStatus: 200,
      httpsStatus: null,
      cloudProvider: "aws",
      server: "x",
      technologies: ["a", "b", "c", "d"],
    }),
    100
  );
});

Deno.test("reads names from certificate records", () => {
  assert.deepEqual(
    parseCertificateNames([
      { name_value: "*.dev.example.com\nWWW.example.com" },
      { name_value: "www.example.com\nw*.example.com\n*.*.example.com" },
      {},
    ]),
    ["dev.example.com", "www.example.com"]
  );
});

Deno.test("an AI answer without a real rating is refused, not filled in", () => {
  assert.equal(
    parseAnalysis('Sure! {"riskLevel":"low","summary":"ok","findings":[]}').riskLevel,
    "low"
  );
  for (const bad of ["I cannot help", "{}", '{"riskLevel":"spicy","summary":"x","findings":[]}']) {
    assert.throws(() => parseAnalysis(bad), /unusable answer/);
  }
});

Deno.test("errors of any kind become text for the log", () => {
  assert.equal(reason(new Error("no route")), "no route");
  assert.equal(reason("plain text"), "plain text");
});

Deno.test("international names are looked up in their ASCII form", () => {
  assert.equal(normaliseDomain("https://Bücher.example/shop"), "xn--bcher-kva.example");
  assert.equal(normaliseDomain("*.example.com"), "*.example.com");
  // Look-alike digits and dots must not hide an address.
  assert.equal(isValidDomain(normaliseDomain("１２７.0.0.1")).valid, false);
  assert.equal(isValidDomain(normaliseDomain("db。internal")).valid, false);
  assert.equal(isValidDomain(normaliseDomain("bü cher.example")).valid, false);
});

Deno.test("the service address of Azure machines is not contacted", () => {
  assert.equal(isPublicIPv4("168.63.129.16"), false);
  assert.equal(isPublicIPv4("168.63.129.17"), true);
});

Deno.test("an AI answer with a broken finding is refused, because the page would fail", () => {
  const answer = (finding: unknown) =>
    JSON.stringify({
      riskLevel: "low",
      summary: "",
      findings: [finding],
      recommendations: [1, "a"],
    });
  for (const bad of [null, {}, { type: "a", severity: 5, description: "b" }]) {
    assert.throws(() => parseAnalysis(answer(bad)), /unusable answer/);
  }
  const good = parseAnalysis(answer({ type: "a", severity: "low", description: "b" }));
  assert.deepEqual(good.recommendations, ["a"]);
});
