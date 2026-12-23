// Every parser of outside input, with random and mutated input. FUZZ_ROUNDS and
// FUZZ_SEED repeat or extend a run.
import assert from "node:assert/strict";
import { isPublicIPv4, isValidDomain, normaliseDomain } from "../_shared/addresses.ts";
import { parseAnalysis } from "../_shared/analysis.ts";
import { detectTechnologies } from "../_shared/detection.ts";
import { RequestError } from "../_shared/http.ts";
import { checkProof, parseResponse, readDnsReply, redirectTarget } from "../_shared/net.ts";
import { parseCertificateNames } from "../_shared/sources.ts";

const ROUNDS = Number(Deno.env.get("FUZZ_ROUNDS") ?? 20_000);
const SEED = Number(Deno.env.get("FUZZ_SEED") ?? 1);

function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]) => items[int(items.length)];
  const pieces = [
    "HTTP/1.1 200 OK",
    "\r\n",
    "\r\n\r\n",
    ":",
    "Location",
    "//",
    "http://",
    "https://",
    "@",
    "..",
    "example.com",
    ".example.com",
    "evil.com",
    "127.0.0.1",
    "10.0.0.1",
    "0x7f.1",
    "[::1]",
    "%2e",
    "\0",
    "\n",
    "é",
    "。",
    "xn--",
    "-",
    "_",
    "token=",
    "a".repeat(64),
    '"',
    "\\",
    "?",
    "#",
    " ",
    "::ffff:127.0.0.1",
    "localhost",
    ".internal",
    ":8080",
    "{",
    "}",
    '{"riskLevel":"low"',
    "*",
  ];
  const text = () =>
    Array.from({ length: int(12) }, () =>
      next() < 0.8 ? pick(pieces) : String.fromCharCode(int(0x250))
    ).join("");
  return { int, pick, text, next };
}

function fuzz(name: string, round: (g: ReturnType<typeof generator>) => void | Promise<void>) {
  Deno.test(`fuzz: ${name}`, async () => {
    const g = generator(SEED);
    for (let i = 0; i < ROUNDS; i++) await round(g);
  });
}

fuzz("a redirect never leaves the domain or plain web traffic", ({ text }) => {
  const target = redirectTarget(text(), new URL("https://www.example.com/a"), "example.com");
  if (!target) return;
  assert.match(target.hostname, /^(.+\.)?example\.com$/);
  assert.match(target.protocol, /^https?:$/);
  assert.equal(target.port + target.username + target.password, "");
});

fuzz("a domain that passes the check is a plain host name", ({ text }) => {
  const name = normaliseDomain(text());
  if (!isValidDomain(name).valid) return;
  assert.match(name, /^[a-z0-9.-]{3,253}$/);
  assert.equal(new URL(`https://${name}/`).hostname, name);
});

fuzz("an address that counts as public is a plain IPv4 address", ({ int, pick, text }) => {
  const part = () => pick([String(int(300)), "0" + int(9), "0x1", "", " 1"]);
  const ip = pick([[part(), part(), part(), part()].join("."), text()]);
  if (isPublicIPv4(ip)) assert.equal(new URL(`http://${ip}/`).hostname, ip);
});

fuzz("an HTTP reply is read or refused, never thrown", ({ int, text }) => {
  const raw = new TextEncoder().encode("HTTP/1.1 200 OK\r\n" + text() + "\r\n\r\n" + text());
  for (let i = int(4); i > 0; i--) raw[int(raw.length)] = int(256);
  const result = parseResponse(raw.slice(0, int(raw.length + 1)));
  if (!result) return;
  assert.ok(result.status >= 0 && result.status <= 999);
  detectTechnologies(result.headers);
});

fuzz(
  "a DNS reply is read or refused, and only this token is a proof",
  async ({ int, pick, text }) => {
    const reply = {
      Status: pick([0, 0, 0, 3, 2, undefined]),
      Answer: Array.from({ length: int(4) }, () => ({ type: pick([1, 5, 16, 28]), data: text() })),
    };
    try {
      const result = readDnsReply(reply);
      assert.ok(result.ips.every(isPublicIPv4));
    } catch (error) {
      assert.match(String(error), /DNS lookup failed/);
      return;
    }
    const token = "b".repeat(64);
    assert.equal(await checkProof("example.com", token, () => Promise.resolve(reply)), false);
  }
);

fuzz("certificate names and AI replies", ({ text }) => {
  assert.ok(parseCertificateNames([{ name_value: text() }, {}]).every((n) => !n.includes("*")));
  try {
    parseAnalysis(text());
  } catch (error) {
    assert.ok(error instanceof RequestError);
  }
});
