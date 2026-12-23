// The scan itself. Everything outside this file is passed in, so tests can run it.
import { isSubdomainOf, isValidDomain, registeredDomain } from "./addresses.ts";
import {
  calculateRiskScore,
  detectAnomaly,
  detectCloudProvider,
  detectTechnologies,
  generatePermutations,
  isResponding,
  type HttpResult,
} from "./detection.ts";
import type { DnsResult } from "./net.ts";
import { detectTakeover } from "./takeover.ts";
import { COMMON_SUBDOMAINS } from "./wordlist.ts";

const CONCURRENCY = 20;
const MAX_NAMES = 2_000;
// Names can point at an address that belongs to somebody else.
const MAX_NAMES_PER_ADDRESS = 200;
// Two for each of these names. It also counts redirects, which can lead to another address.
const MAX_REQUESTS_PER_ADDRESS = 400;
const WILDCARD_PROBES = 5;
const MAX_HEADER_TEXT = 200;
const PERMUTATION_BASES = [
  "api",
  "app",
  "dev",
  "staging",
  "test",
  "admin",
  "portal",
  "mail",
  "www",
];

export interface ScanOptions {
  ctLogs?: boolean;
  dnsBruteforce?: boolean;
  httpProbe?: boolean;
  techFingerprint?: boolean;
  takeoverCheck?: boolean;
}

export interface Finding {
  name: string;
  status: "active" | "inactive" | "unknown";
  ip_addresses: string[];
  http_status: number | null;
  https_status: number | null;
  technologies: string[];
  server: string | null;
  cloud_provider: string | null;
  risk_score: number;
  is_anomaly: boolean;
  anomaly_reason: string | null;
  takeover_vulnerable: boolean;
  takeover_type: string | null;
  takeover_evidence: string | null;
  cname_record: string | null;
  dns_records: { A: string[]; AAAA: string[]; CNAME: string | null };
  wayback_urls: string[];
}

export interface ScanDeps {
  resolve: (name: string, signal?: AbortSignal) => Promise<DnsResult>;
  /** Fetches a page without leaving the domain in "scope". */
  get: (
    url: string,
    scope: string,
    signal: AbortSignal,
    /** Asked before every request, also after a redirect. */
    mayContact: (ip: string) => boolean
  ) => Promise<HttpResult | null>;
  /** True if a name does not exist, which is not the same as having no address. */
  isMissing: (name: string, signal?: AbortSignal) => Promise<boolean>;
  certificateNames: (domain: string, signal?: AbortSignal) => Promise<string[]>;
  waybackUrls: (name: string, signal?: AbortSignal) => Promise<string[]>;
  /** Saves progress. Returns false when the owner has stopped the scan. */
  report: (progress: number, stage: string) => Promise<boolean>;
  randomLabel: () => string;
  /** Aborted when the platform is about to stop this worker. What was found is still saved. */
  leaving?: AbortSignal;
}

export interface ScanOutcome {
  findings: Finding[];
  notes: string[];
  partial: boolean;
  cancelled: boolean;
}

const addressesOf = (dns: DnsResult) => [...dns.ips, ...dns.privateIps, ...dns.ipv6];

async function forEachLimited<T>(
  items: T[],
  signal: AbortSignal,
  work: (item: T) => Promise<void>
): Promise<number> {
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length && !signal.aborted) {
      const item = items[next++];
      await work(item);
      if (!signal.aborted) done++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return done;
}

export async function runScan(
  domain: string,
  options: ScanOptions,
  deps: ScanDeps,
  timeLimitMs: number,
  maxWebChecks = MAX_NAMES
): Promise<ScanOutcome> {
  const notes: string[] = [];
  const stop = new AbortController();
  let cancelled = false;
  let ended: string | null = null;
  const endEarly = (why: string) => {
    ended ??= why;
    stop.abort();
  };
  const timer = setTimeout(() => endEarly("The time limit was reached"), timeLimitMs);
  const onLeaving = () => endEarly("The scan was too much work for one worker");
  if (deps.leaving?.aborted) onLeaving();
  deps.leaving?.addEventListener("abort", onLeaving);

  let lastReport = 0;
  const report = async (progress: number, stage: string, force = false) => {
    if (!force && Date.now() - lastReport < 1_000) return;
    lastReport = Date.now();
    if (!(await deps.report(Math.round(progress), stage))) {
      cancelled = true;
      stop.abort();
    }
  };

  try {
    await report(2, "Reading certificate logs", true);
    // Names that do not come from guessing. The domain itself can be at risk too.
    const known = new Set([domain]);
    if (options.ctLogs !== false && !stop.signal.aborted) {
      try {
        for (const name of await deps.certificateNames(domain, stop.signal)) {
          if (isSubdomainOf(name, domain) && isValidDomain(name).valid) known.add(name);
        }
      } catch {
        notes.push("Certificate logs were unavailable.");
      }
    }

    const guessed = new Set<string>();
    if (options.dnsBruteforce !== false) {
      for (const label of COMMON_SUBDOMAINS) guessed.add(`${label}.${domain}`);
      for (const base of PERMUTATION_BASES) {
        for (const name of generatePermutations(base, domain)) guessed.add(name);
      }
    }

    // A wildcard record answers for every name, so guesses that match it prove nothing.
    // Several questions, because some of these records give another address each time.
    const wildcard = { aliases: new Set<string>(), addresses: new Set<string>(), varies: false };
    let wildcardUnknown = false;
    if (guessed.size > 0 && !stop.signal.aborted) {
      try {
        const probes = await Promise.all(
          Array.from({ length: WILDCARD_PROBES }, () =>
            deps.resolve(`${deps.randomLabel()}.${domain}`, stop.signal)
          )
        );
        const seen = new Set<string>();
        for (const probe of probes.filter((p) => p.exists)) {
          const addresses = addressesOf(probe);
          if (probe.cname) wildcard.aliases.add(probe.cname);
          else {
            for (const ip of addresses) wildcard.addresses.add(ip);
            seen.add(addresses.sort().join());
          }
        }
        wildcard.varies = seen.size > 1;
        if (wildcard.varies) {
          notes.push(
            "This domain has a wildcard DNS record whose addresses change. Guessed names without an alias are left out, because they cannot be told apart from it."
          );
        } else if (seen.size > 0 || wildcard.aliases.size > 0) {
          notes.push(
            "This domain has a wildcard DNS record. Guessed names that match it are left out."
          );
        }
      } catch {
        wildcardUnknown = !stop.signal.aborted;
        notes.push(
          "Could not check for a wildcard DNS record, so some of the guessed names may not be real."
        );
      }
    }
    const isWildcard = (dns: DnsResult) =>
      dns.cname
        ? wildcard.aliases.has(dns.cname)
        : wildcard.varies || addressesOf(dns).every((ip) => wildcard.addresses.has(ip));

    const all = [...new Set([...known, ...guessed])];
    const names = all.slice(0, MAX_NAMES);
    if (all.length > names.length) {
      notes.push(`Only the first ${MAX_NAMES} of ${all.length} names were checked.`);
    }

    const found: { name: string; dns: DnsResult }[] = [];
    let dnsFailures = 0;
    let checked = 0;
    await report(10, "Looking up names", true);
    await forEachLimited(names, stop.signal, async (name) => {
      try {
        const dns = await deps.resolve(name, stop.signal);
        if (dns.exists && (known.has(name) || !isWildcard(dns))) found.push({ name, dns });
      } catch {
        if (!stop.signal.aborted) dnsFailures++;
      }
      checked++;
      await report(10 + (40 * checked) / names.length, "Looking up names");
    });
    if (names.length > 0 && dnsFailures === names.length) {
      throw new Error("DNS lookups are not working right now.");
    }
    if (dnsFailures > 0) notes.push(`${dnsFailures} DNS lookups failed.`);

    const findings: Finding[] = [];
    let probed = 0;
    if (!stop.signal.aborted) await report(50, "Checking web servers", true);
    // Names found before the time limit are still saved, without a web check.
    const unprobed = new Set(found.map((f) => f.name));
    const build = (
      name: string,
      dns: DnsResult,
      web: WebResult | null,
      unregistered: string | null = null
    ): Finding => {
      const anomaly = detectAnomaly(name, domain);
      const takeover =
        options.takeoverCheck === false
          ? { vulnerable: false, service: null, evidence: null }
          : detectTakeover(dns, web?.page ?? null, unregistered);
      const cloud = detectCloudProvider(name, dns.cname);
      const resolvesToPrivate = dns.privateIps.length > 0;
      const technologies = options.techFingerprint === false ? [] : (web?.technologies ?? []);
      const reasons = [
        anomaly.reason,
        resolvesToPrivate ? "Public DNS points to a private address (not contacted)" : null,
      ].filter(Boolean);
      return {
        name,
        status:
          web === null ? "unknown" : isResponding(web.http, web.https) ? "active" : "inactive",
        ip_addresses: dns.ips,
        http_status: web?.http ?? null,
        https_status: web?.https ?? null,
        technologies,
        server: web?.server ?? null,
        cloud_provider: cloud,
        risk_score: calculateRiskScore({
          isAnomaly: anomaly.isAnomaly,
          takeoverVulnerable: takeover.vulnerable,
          resolvesToPrivate,
          httpStatus: web?.http ?? null,
          httpsStatus: web?.https ?? null,
          cloudProvider: cloud,
          server: web?.server ?? null,
          technologies,
        }),
        is_anomaly: anomaly.isAnomaly || resolvesToPrivate,
        anomaly_reason: reasons.length ? reasons.join("; ") : null,
        takeover_vulnerable: takeover.vulnerable,
        takeover_type: takeover.service,
        takeover_evidence: takeover.evidence,
        cname_record: dns.cname,
        dns_records: { A: dns.ips, AAAA: dns.ipv6, CNAME: dns.cname },
        wayback_urls: web?.wayback ?? [],
      };
    };

    const contacts = new Map<string, number>();
    const requests = new Map<string, number>();
    let spared = 0;
    const toProbe = found.slice(0, maxWebChecks);
    await forEachLimited(toProbe, stop.signal, async ({ name, dns }) => {
      const canProbe =
        options.httpProbe !== false && dns.privateIps.length === 0 && dns.ips.length > 0;
      let web: WebResult | null = null;
      const before = contacts.get(dns.ips[0]) ?? 0;
      if (canProbe && before >= MAX_NAMES_PER_ADDRESS) spared++;
      else if (canProbe) {
        contacts.set(dns.ips[0], before + 1);
        let refused = false;
        web = await probe(name, domain, deps, stop.signal, (ip) => {
          const count = requests.get(ip) ?? 0;
          refused ||= count >= MAX_REQUESTS_PER_ADDRESS;
          if (count < MAX_REQUESTS_PER_ADDRESS) requests.set(ip, count + 1);
          return count < MAX_REQUESTS_PER_ADDRESS;
        });
        if (stop.signal.aborted) return;
        if (refused && !web.page) {
          web = null;
          spared++;
        }
      }
      let unregistered: string | null = null;
      if (dns.dangling && options.takeoverCheck !== false) {
        // Only DNS is asked about the domain. It belongs to nobody, or to somebody else.
        const target = registeredDomain(dns.chain.at(-1)!);
        if (target && target !== registeredDomain(domain)) {
          const missing = await deps.isMissing(target, stop.signal).catch(() => false);
          if (missing) unregistered = target;
        }
      }
      findings.push(build(name, dns, web, unregistered));
      unprobed.delete(name);
      probed++;
      await report(50 + (45 * probed) / toProbe.length, "Checking web servers");
    });
    for (const { name, dns } of found) {
      if (unprobed.has(name)) findings.push(build(name, dns, null));
    }
    if (ended) {
      notes.push(
        `${ended}: ${checked} of ${names.length} names looked up, ` +
          `${probed} of ${found.length} web servers checked.`
      );
    }
    const left = found.length - toProbe.length;
    if (left > 0 && !ended) {
      notes.push(
        `${left} web servers were not checked, because an earlier try was stopped before its end.`
      );
    }
    if (spared > 0) {
      notes.push(
        `${spared} names were not contacted, because too many others share their address.`
      );
    }
    findings.sort((a, b) => b.risk_score - a.risk_score || a.name.localeCompare(b.name));
    return {
      findings,
      notes,
      partial:
        ended !== null ||
        left > 0 ||
        dnsFailures > 0 ||
        spared > 0 ||
        wildcardUnknown ||
        all.length > names.length,
      cancelled,
    };
  } finally {
    clearTimeout(timer);
    deps.leaving?.removeEventListener("abort", onLeaving);
  }
}

interface WebResult {
  http: number | null;
  https: number | null;
  server: string | null;
  technologies: string[];
  page: HttpResult | null;
  wayback: string[];
}

async function probe(
  name: string,
  domain: string,
  deps: ScanDeps,
  signal: AbortSignal,
  mayContact: (ip: string) => boolean
): Promise<WebResult> {
  const get = (scheme: string) => deps.get(`${scheme}://${name}/`, domain, signal, mayContact);
  const secure = await get("https");
  const plain = secure || signal.aborted ? null : await get("http");
  const result = secure ?? plain;
  let wayback: string[] = [];
  if (result && !signal.aborted) {
    try {
      wayback = await deps.waybackUrls(name, signal);
    } catch {
      // The archive is optional information.
    }
  }
  return {
    http: plain?.status ?? null,
    https: secure?.status ?? null,
    server: result?.headers.get("server")?.slice(0, MAX_HEADER_TEXT) ?? null,
    technologies: result
      ? detectTechnologies(result.headers).map((t) => t.slice(0, MAX_HEADER_TEXT))
      : [],
    page: result,
    wayback,
  };
}
