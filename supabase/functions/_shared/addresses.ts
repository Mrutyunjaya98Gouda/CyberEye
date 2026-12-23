// Decides which names and addresses the scanner may contact.
import { getDomain } from "npm:tldts@7.6.10";

const DOMAIN_REGEX =
  /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;

const INTERNAL_SUFFIXES = [
  ".local",
  ".internal",
  ".localhost",
  ".localdomain",
  ".lan",
  ".home",
  ".corp",
  ".private",
  ".intranet",
  ".arpa",
];

const BLOCKED_DOMAINS = ["metadata.google.internal", "metadata.azure.com"];

export function normaliseDomain(input: string): string {
  const name = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
  // DNS holds an international name such as "bücher.example" in its ASCII form.
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(name) || !URL.canParse(`https://${name}/`)) return name;
  return new URL(`https://${name}/`).hostname;
}

export function isValidDomain(domain: string): { valid: boolean; error?: string } {
  const name = domain.toLowerCase();
  if (/^[\d.]+$/.test(name)) {
    return { valid: false, error: "IP addresses are not allowed. Please provide a domain name." };
  }
  if (name.includes(":")) {
    return {
      valid: false,
      error: "Ports and IPv6 addresses are not allowed. Please provide a domain name.",
    };
  }
  if (BLOCKED_DOMAINS.some((d) => name === d || name.endsWith("." + d))) {
    return { valid: false, error: "This domain is not allowed for scanning." };
  }
  if (INTERNAL_SUFFIXES.some((suffix) => name.endsWith(suffix))) {
    return { valid: false, error: "Internal/local domains are not allowed for scanning." };
  }
  // The second check refuses broken international names, which no URL can hold.
  if (!DOMAIN_REGEX.test(name) || !URL.canParse(`https://${name}/`)) {
    return { valid: false, error: "Invalid domain format. Please provide a valid domain name." };
  }
  return { valid: true };
}

/**
 * Refuses names under which other people register their own names, such as
 * "co.uk" or "github.io". Nobody can own the names below them. The list comes
 * with the tldts package and includes the private section.
 */
export function isPublicSuffix(domain: string): boolean {
  return getDomain(domain, { allowPrivateDomains: true }) === null;
}

export function isSubdomainOf(name: string, domain: string): boolean {
  return name.endsWith("." + domain);
}

// Every IPv4 block that is not ordinary public unicast space (IANA special-purpose registry).
const NON_PUBLIC_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  // Public by its number, but on Azure it is a service of the machine itself.
  ["168.63.129.16", 32],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function toNumber(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    // Leading zeros are refused because some parsers read them as octal.
    if (!/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

/** True only for a well-formed, publicly routable IPv4 address. */
export function isPublicIPv4(ip: string): boolean {
  const value = toNumber(ip);
  if (value === null) return false;
  return !NON_PUBLIC_BLOCKS.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    return Math.floor(value / size) === Math.floor(toNumber(base)! / size);
  });
}

/** The part of a name that somebody registers, such as "example.co.uk". */
export function registeredDomain(name: string): string | null {
  return getDomain(name);
}
