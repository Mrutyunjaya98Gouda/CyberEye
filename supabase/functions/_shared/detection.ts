// Pure detection rules. No network or database access, so tests import this file directly.

export function generatePermutations(base: string, domain: string): string[] {
  const suffixes = ["1", "2", "01", "02", "-dev", "-prod", "-api", "-v2", "-new", "-old", "-test"];
  const prefixes = ["dev-", "staging-", "test-", "api-", "admin-", "internal-", "prod-"];

  const permutations: string[] = [];

  // Add suffix permutations
  for (const suffix of suffixes) {
    permutations.push(`${base}${suffix}.${domain}`);
  }

  // Add prefix permutations
  for (const prefix of prefixes) {
    permutations.push(`${prefix}${base}.${domain}`);
  }

  return permutations;
}

const ANOMALY_PATTERNS = [
  /backup/i,
  /bak/i,
  /old/i,
  /temp/i,
  /tmp/i,
  /test/i,
  /dev/i,
  /staging/i,
  /internal/i,
  /admin/i,
  /debug/i,
  /legacy/i,
  /archive/i,
];

const CLOUD_PATTERNS: Record<string, RegExp[]> = {
  aws: [/\.amazonaws\.com$/i, /\.aws\.amazon\.com$/i, /s3\./i, /ec2\./i, /\.elb\./i],
  azure: [
    /\.azure\.com$/i,
    /\.azurewebsites\.net$/i,
    /\.cloudapp\.azure\.com$/i,
    /\.blob\.core\.windows\.net$/i,
  ],
  gcp: [
    /\.googleapis\.com$/i,
    /\.appspot\.com$/i,
    /\.cloud\.google\.com$/i,
    /\.storage\.googleapis\.com$/i,
  ],
  cloudflare: [/\.cloudflare\.com$/i, /\.cdn\.cloudflare\.net$/i],
  digitalocean: [/\.digitalocean\.com$/i, /\.digitaloceanspaces\.com$/i],
  heroku: [/\.herokuapp\.com$/i],
  vercel: [/\.vercel\.app$/i, /\.now\.sh$/i],
  netlify: [/\.netlify\.app$/i, /\.netlify\.com$/i],
};

// A service is listed only with text that it shows for an unclaimed name.
const TAKEOVER_FINGERPRINTS: Record<string, { patterns: RegExp[]; errorSignatures: string[] }> = {
  "AWS S3": {
    patterns: [/\.s3\.amazonaws\.com$/i, /\.s3-[a-z0-9-]+\.amazonaws\.com$/i],
    errorSignatures: ["NoSuchBucket", "The specified bucket does not exist"],
  },
  "GitHub Pages": {
    patterns: [/\.github\.io$/i],
    errorSignatures: ["There isn't a GitHub Pages site here"],
  },
  Heroku: {
    patterns: [/\.herokuapp\.com$/i],
    errorSignatures: [
      "no-such-app",
      "There is no app configured at that hostname",
      "herokucdn.com/error-pages",
    ],
  },
  Azure: {
    patterns: [/\.azurewebsites\.net$/i, /\.cloudapp\.azure\.com$/i],
    errorSignatures: ["404 Web Site not found"],
  },
  Pantheon: {
    patterns: [/\.pantheon\.io$/i],
    errorSignatures: ["404 error unknown site", "The gods are wise"],
  },
  Fastly: {
    patterns: [/\.fastly\.net$/i],
    errorSignatures: ["Fastly error: unknown domain"],
  },
  Shopify: {
    patterns: [/\.myshopify\.com$/i],
    errorSignatures: ["Sorry, this shop is currently unavailable"],
  },
  Tumblr: {
    patterns: [/\.tumblr\.com$/i],
    errorSignatures: ["There's nothing here", "Whatever you were looking for"],
  },
  WordPress: {
    patterns: [/\.wordpress\.com$/i],
    errorSignatures: ["Do you want to register"],
  },
  Ghost: {
    patterns: [/\.ghost\.io$/i],
    errorSignatures: ["The thing you were looking for is no longer here"],
  },
};

const TECH_SIGNATURES = {
  headers: {
    "x-powered-by": (v: string) => v,
    "x-aspnet-version": () => "ASP.NET",
    "x-aspnetmvc-version": () => "ASP.NET MVC",
    "x-drupal-cache": () => "Drupal",
    "x-generator": (v: string) => v,
    "x-shopify-stage": () => "Shopify",
    "x-vercel-id": () => "Vercel",
    "x-amz-cf-id": () => "AWS CloudFront",
    "x-amz-cf-pop": () => "AWS CloudFront",
    "x-amz-request-id": () => "AWS S3",
    "cf-ray": () => "Cloudflare",
    "x-github-request-id": () => "GitHub",
    "x-served-by": (v: string) => (v.includes("cache") ? "Varnish/Fastly" : v),
    via: (v: string) =>
      v.includes("cloudfront") ? "AWS CloudFront" : v.includes("varnish") ? "Varnish" : null,
    "x-cache": (v: string) => (v.includes("cloudfront") ? "AWS CloudFront" : null),
    "x-fw-version": () => "Flywheel",
    "x-kinsta-cache": () => "Kinsta",
    "x-litespeed-cache": () => "LiteSpeed",
    "x-sucuri-id": () => "Sucuri",
  } as Record<string, (v: string) => string | null>,

  serverPatterns: [
    { pattern: /nginx/i, tech: "Nginx" },
    { pattern: /apache/i, tech: "Apache" },
    { pattern: /cloudflare/i, tech: "Cloudflare" },
    { pattern: /microsoft-iis/i, tech: "Microsoft IIS" },
    { pattern: /litespeed/i, tech: "LiteSpeed" },
    { pattern: /openresty/i, tech: "OpenResty" },
    { pattern: /caddy/i, tech: "Caddy" },
    { pattern: /gunicorn/i, tech: "Gunicorn (Python)" },
    { pattern: /uvicorn/i, tech: "Uvicorn (Python)" },
    { pattern: /express/i, tech: "Express.js" },
    { pattern: /kestrel/i, tech: "Kestrel (.NET)" },
  ],

  cookies: {
    PHPSESSID: "PHP",
    JSESSIONID: "Java",
    "ASP.NET_SessionId": "ASP.NET",
    _rails_session: "Ruby on Rails",
    laravel_session: "Laravel (PHP)",
    CAKEPHP: "CakePHP",
    ci_session: "CodeIgniter (PHP)",
    symfony: "Symfony (PHP)",
    django: "Django (Python)",
    "express.sid": "Express.js",
  } as Record<string, string>,
};

export interface HttpResult {
  status: number;
  headers: Headers;
  body: string;
}

export function detectTechnologies(headers: Headers): string[] {
  const found = new Set<string>();
  for (const [name, detector] of Object.entries(TECH_SIGNATURES.headers)) {
    const value = headers.get(name);
    const tech = value && detector(value);
    if (tech) found.add(tech);
  }
  const server = headers.get("server") ?? "";
  for (const { pattern, tech } of TECH_SIGNATURES.serverPatterns) {
    if (pattern.test(server)) found.add(tech);
  }
  const cookies = headers.get("set-cookie") ?? "";
  for (const [cookie, tech] of Object.entries(TECH_SIGNATURES.cookies)) {
    if (cookies.includes(cookie)) found.add(tech);
  }
  return [...found];
}

export function detectCloudProvider(subdomain: string, cname: string | null): string | null {
  const targets = [subdomain, cname].filter((t): t is string => Boolean(t));
  for (const [provider, patterns] of Object.entries(CLOUD_PATTERNS)) {
    if (patterns.some((pattern) => targets.some((target) => pattern.test(target)))) return provider;
  }
  return null;
}

/** Checks the labels before the scanned domain, so that scanning "latest.com" flags nothing. */
export function detectAnomaly(
  subdomain: string,
  domain: string
): { isAnomaly: boolean; reason: string | null } {
  const labels = subdomain.endsWith("." + domain)
    ? subdomain.slice(0, -domain.length - 1)
    : subdomain;
  const match = ANOMALY_PATTERNS.find((pattern) => pattern.test(labels));
  return match
    ? { isAnomaly: true, reason: `Name suggests a non-public system: ${match.source}` }
    : { isAnomaly: false, reason: null };
}

/**
 * Reports a takeover risk only with evidence: the CNAME points at a known
 * service, and that service says the name is unclaimed. Pointing at a hosted
 * service is normal and is not a finding.
 */
export function detectTakeover(
  cname: string | null,
  body: string | null
): { vulnerable: boolean; service: string | null } {
  if (!cname) return { vulnerable: false, service: null };
  for (const [service, { patterns, errorSignatures }] of Object.entries(TAKEOVER_FINGERPRINTS)) {
    if (patterns.some((pattern) => pattern.test(cname))) {
      const unclaimed = Boolean(body) && errorSignatures.some((text) => body!.includes(text));
      return { vulnerable: unclaimed, service: unclaimed ? service : null };
    }
  }
  return { vulnerable: false, service: null };
}

export interface RiskInput {
  isAnomaly: boolean;
  takeoverVulnerable: boolean;
  resolvesToPrivate: boolean;
  httpStatus: number | null;
  httpsStatus: number | null;
  cloudProvider: string | null;
  server: string | null;
  technologies: string[];
}

export function calculateRiskScore(data: RiskInput): number {
  let score = 0;
  if (data.takeoverVulnerable) score += 60;
  if (data.isAnomaly) score += 20;
  if (data.resolvesToPrivate) score += 15;
  if (data.httpStatus !== null && data.httpsStatus === null) score += 15;
  if (data.httpStatus === 200 || data.httpsStatus === 200) score += 5;
  if (data.cloudProvider) score += 5;
  if (data.server) score += 2;
  score += Math.min(data.technologies.length * 2, 6);
  return Math.min(score, 100);
}

export function isResponding(httpStatus: number | null, httpsStatus: number | null): boolean {
  return [httpStatus, httpsStatus].some((status) => status !== null && status < 500);
}
