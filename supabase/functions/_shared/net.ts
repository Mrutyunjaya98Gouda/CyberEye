// DNS and HTTP for scans. Every connection goes to an address that was checked
// first, so a name cannot be re-pointed at a private address after the check.
/// <reference lib="deno.ns" />
import { isPublicIPv4, isValidDomain } from "./addresses.ts";
import type { HttpResult } from "./detection.ts";

const USER_AGENT = "CyberEye/2.1 (authorised attack surface scan)";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_HEADER_BYTES = 32 * 1024;
const MAX_REDIRECTS = 3;

export interface DnsResult {
  exists: boolean;
  ips: string[];
  privateIps: string[];
  cname: string | null;
}

interface DohAnswer {
  type: number;
  data: string;
}

export function readDnsAnswers(answers: DohAnswer[]): DnsResult {
  const addresses = answers.filter((a) => a.type === 1).map((a) => a.data);
  // The first CNAME is the record on the name itself. Later ones belong to its target.
  const cname = answers.find((a) => a.type === 5)?.data.replace(/\.$/, "") ?? null;
  return {
    exists: addresses.length > 0 || cname !== null,
    ips: addresses.filter(isPublicIPv4),
    privateIps: addresses.filter((ip) => !isPublicIPv4(ip)),
    cname,
  };
}

/** Throws unless the resolver gave a definite answer, so a failure is not read as "no such name". */
export function readDnsReply(reply: { Status?: number; Answer?: DohAnswer[] }): DnsResult {
  const NOERROR = 0;
  const NXDOMAIN = 3;
  if (reply.Status !== NOERROR && reply.Status !== NXDOMAIN) {
    throw new Error(`DNS lookup failed with status ${reply.Status}`);
  }
  return readDnsAnswers(reply.Answer ?? []);
}

export async function resolveDNS(name: string, signal?: AbortSignal): Promise<DnsResult> {
  const response = await fetch(
    `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=A`,
    { signal: withTimeout(5_000, signal) }
  );
  if (!response.ok) throw new Error(`DNS resolver returned ${response.status}`);
  return readDnsReply(await response.json());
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

/** Returns the target of a redirect only if it is plain web traffic to a valid name. */
export function redirectTarget(location: string | null, from: URL): URL | null {
  if (!location) return null;
  let next: URL;
  try {
    next = new URL(location, from);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(next.protocol) || next.port !== "") return null;
  if (next.username || next.password || !isValidDomain(next.hostname).valid) return null;
  return next;
}

/** Fetches a URL and follows a few redirects, checking the address at every step. */
export async function safeGet(
  start: string,
  signal?: AbortSignal,
  deps: ProbeDeps = { resolve: resolveDNS, request: requestAddress }
): Promise<HttpResult | null> {
  const limit = withTimeout(8_000, signal);
  let url = new URL(start);
  let first: HttpResult | null = null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const { ips, privateIps } = await deps.resolve(url.hostname, limit);
      if (ips.length === 0 || privateIps.length > 0) break;
      const result = await deps.request(ips[0], url, limit, url.protocol === "https:" ? 443 : 80);
      if (!result) break;
      first ??= result;
      const next =
        result.status >= 300 && result.status < 400
          ? redirectTarget(result.headers.get("location"), url)
          : null;
      if (!next) return result;
      url = next;
    }
  } catch {
    // Unreachable, timed out or bad certificate. Report what was seen, if anything.
  }
  return first;
}
