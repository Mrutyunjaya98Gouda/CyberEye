// DNS and HTTP for scans. Every connection goes to an address that was checked
// first, so a name cannot be re-pointed at a private address after the check.
/// <reference lib="deno.ns" />
import { isPublicIPv4, isSubdomainOf, isValidDomain } from "./addresses.ts";
import type { HttpResult } from "./detection.ts";

const USER_AGENT = "CyberEye/3.0 (scan requested by the verified domain owner)";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_HEADER_BYTES = 32 * 1024;
const MAX_REDIRECTS = 3;
// A name can have thousands of addresses. Its owner decides, and every one would be stored.
const MAX_ADDRESSES = 20;

export interface DnsResult {
  exists: boolean;
  /** Public IPv4 addresses. Only these are ever contacted. */
  ips: string[];
  privateIps: string[];
  /** Reported and never contacted, because the platform has no IPv6 route. */
  ipv6: string[];
  /** The record on the name itself. */
  cname: string | null;
  /** Every CNAME on the way to the addresses. */
  chain: string[];
  /** The name is an alias of a name that does not exist. */
  dangling: boolean;
}

interface DohAnswer {
  type: number;
  data: string;
}
export interface DohReply {
  Status?: number;
  Answer?: DohAnswer[];
}

const NOERROR = 0;
const NXDOMAIN = 3;
const TYPE = { A: 1, CNAME: 5, TXT: 16, AAAA: 28 } as const;

/** Throws unless the resolver gave a definite answer, so a failure is not read as "no such name". */
function answers(reply: DohReply): DohAnswer[] {
  if (reply.Status !== NOERROR && reply.Status !== NXDOMAIN) {
    throw new Error(`DNS lookup failed with status ${reply.Status}`);
  }
  return reply.Answer ?? [];
}

export function readDnsReply(reply: DohReply, ipv6Reply?: DohReply): DnsResult {
  const records = answers(reply);
  const data = (type: number, from = records) =>
    from.filter((a) => a.type === type).map((a) => a.data);
  const addresses = data(TYPE.A);
  const ipv6 = ipv6Reply ? data(TYPE.AAAA, answers(ipv6Reply)) : [];
  const chain = data(TYPE.CNAME).map((name) => name.toLowerCase().replace(/\.$/, ""));
  return {
    exists: addresses.length > 0 || ipv6.length > 0 || chain.length > 0,
    ips: addresses.filter(isPublicIPv4).slice(0, MAX_ADDRESSES),
    privateIps: addresses.filter((ip) => !isPublicIPv4(ip)).slice(0, MAX_ADDRESSES),
    ipv6: ipv6.slice(0, MAX_ADDRESSES),
    cname: chain[0] ?? null,
    chain,
    dangling: chain.length > 0 && reply.Status === NXDOMAIN,
  };
}

// Two operators, both of which check DNSSEC signatures.
export const RESOLVERS = ["https://dns.google/resolve", "https://cloudflare-dns.com/dns-query"];

export type Ask = (
  resolver: string,
  name: string,
  type: keyof typeof TYPE,
  signal?: AbortSignal
) => Promise<DohReply>;

const askResolver: Ask = async (resolver, name, type, signal) => {
  const response = await fetch(`${resolver}?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { Accept: "application/dns-json" },
    signal: withTimeout(5_000, signal),
  });
  if (!response.ok) throw new Error(`DNS resolver returned ${response.status}`);
  return await response.json();
};

export async function resolveDNS(
  name: string,
  signal?: AbortSignal,
  ask: Ask = askResolver
): Promise<DnsResult> {
  let failure: unknown;
  for (const resolver of RESOLVERS) {
    try {
      const reply = await ask(resolver, name, "A", signal);
      // A name that does not exist has no records of any type.
      if (reply.Status === NXDOMAIN) return readDnsReply(reply);
      return readDnsReply(reply, await ask(resolver, name, "AAAA", signal));
    } catch (error) {
      failure = error;
      if (signal?.aborted) break;
    }
  }
  throw failure;
}

/** True only if every resolver says that nothing exists at or below this name. */
export async function isMissing(
  name: string,
  signal?: AbortSignal,
  ask: Ask = askResolver
): Promise<boolean> {
  const replies = await Promise.all(RESOLVERS.map((r) => ask(r, name, "A", signal)));
  return replies.every((reply) => reply.Status === NXDOMAIN);
}

// ---- Proof of control ----
// Follows draft-ietf-dnsop-domain-verification-techniques: a label with an
// underscore, which cannot be a host name, and a random token for each user.

export const proofName = (domain: string) => `_cybereye-challenge.${domain}`;

function hasToken(reply: DohReply, token: string): boolean {
  const records = answers(reply);
  // An alias would let whoever controls its target prove control of this domain.
  if (records.some((a) => a.type === TYPE.CNAME)) return false;
  return records
    .filter((a) => a.type === TYPE.TXT)
    .some(({ data }) => {
      // Long records arrive as several quoted strings.
      const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
      const text = parts.length ? parts.join("") : data;
      const [first] = text.trim().split(/\s+/);
      return /^token=/i.test(first) && first.slice(6) === token;
    });
}

/**
 * True or false only if all resolvers agree. Otherwise it throws, because a
 * record that only one of them sees is still spreading, or is forged.
 */
export async function checkProof(
  domain: string,
  token: string,
  ask: Ask = askResolver
): Promise<boolean> {
  const seen = await Promise.all(
    RESOLVERS.map(async (r) => hasToken(await ask(r, proofName(domain), "TXT"), token))
  );
  if (seen.some((s) => s !== seen[0])) throw new Error("The DNS resolvers do not agree yet.");
  return seen[0];
}

function withTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function parseResponse(raw: Uint8Array): HttpResult | null {
  // Latin-1 keeps one character per byte, which makes the header offset exact.
  const text = new TextDecoder("latin1").decode(raw);
  const end = text.indexOf("\r\n\r\n");
  if (end < 0) return null;
  const [statusLine, ...lines] = text.slice(0, end).split("\r\n");
  const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(statusLine)?.[1]);
  if (!status) return null;
  const headers = new Headers();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    try {
      headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
    } catch {
      // Skip a malformed header and keep the rest.
    }
  }
  const body = new TextDecoder().decode(raw.slice(end + 4, end + 4 + MAX_BODY_BYTES));
  return { status, headers, body };
}

/** One GET to a fixed address. The host name is used only for TLS and the Host header. */
export async function requestAddress(
  ip: string,
  url: URL,
  signal: AbortSignal,
  port: number
): Promise<HttpResult | null> {
  signal.throwIfAborted();
  // Not every runtime can abort a connection attempt, so do not wait for it after the limit.
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([exchange(ip, url, signal, port), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function exchange(
  ip: string,
  url: URL,
  signal: AbortSignal,
  port: number
): Promise<HttpResult | null> {
  let conn: Deno.Conn = await Deno.connect({ hostname: ip, port, signal });
  const close = () => {
    try {
      conn.close();
    } catch {
      // Already closed.
    }
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    if (url.protocol === "https:") {
      conn = await Deno.startTls(conn as Deno.TcpConn, { hostname: url.hostname });
    }
    const request =
      `GET ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.hostname}\r\n` +
      `User-Agent: ${USER_AGENT}\r\nAccept: */*\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`;
    const writer = conn.writable.getWriter();
    await writer.write(new TextEncoder().encode(request));
    writer.releaseLock();

    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = conn.readable.getReader();
    while (size < MAX_HEADER_BYTES + MAX_BODY_BYTES) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        // Many servers close TLS abruptly. Keep what already arrived.
        if (size > 0) break;
        throw error;
      }
      if (chunk.done) break;
      chunks.push(chunk.value);
      size += chunk.value.length;
    }
    const raw = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      raw.set(chunk, offset);
      offset += chunk.length;
    }
    return parseResponse(raw);
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}

export interface ProbeDeps {
  resolve: (name: string, signal?: AbortSignal) => Promise<DnsResult>;
  request: typeof requestAddress;
}

/**
 * Returns the target of a redirect only if it is plain web traffic inside the
 * verified domain. Following it further would let the owner of one domain send
 * requests to somebody else's.
 */
export function redirectTarget(location: string | null, from: URL, scope: string): URL | null {
  if (!location) return null;
  let next: URL;
  try {
    next = new URL(location, from);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(next.protocol) || next.port !== "") return null;
  if (next.username || next.password || !isValidDomain(next.hostname).valid) return null;
  if (next.hostname !== scope && !isSubdomainOf(next.hostname, scope)) return null;
  return next;
}

/**
 * Fetches a URL and follows a few redirects in the domain, checking the address at every step.
 * "mayContact" is asked before every request, because the owner of the names decides where
 * a redirect or a second lookup leads.
 */
export async function safeGet(
  start: string,
  scope: string,
  signal?: AbortSignal,
  mayContact: (ip: string) => boolean = () => true,
  deps: ProbeDeps = { resolve: resolveDNS, request: requestAddress }
): Promise<HttpResult | null> {
  const limit = withTimeout(8_000, signal);
  let url = new URL(start);
  let first: HttpResult | null = null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const { ips, privateIps } = await deps.resolve(url.hostname, limit);
      if (ips.length === 0 || privateIps.length > 0 || !mayContact(ips[0])) break;
      const result = await deps.request(ips[0], url, limit, url.protocol === "https:" ? 443 : 80);
      if (!result) break;
      first ??= result;
      const next =
        result.status >= 300 && result.status < 400
          ? redirectTarget(result.headers.get("location"), url, scope)
          : null;
      if (!next) return result;
      url = next;
    }
  } catch {
    // Unreachable, timed out or bad certificate. Report what was seen, if anything.
  }
  return first;
}
