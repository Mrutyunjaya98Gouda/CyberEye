// Public data sources used by a scan. Both throw when they are unavailable.
const HEADERS = { "User-Agent": "CyberEye/2.1" };

export async function certificateNames(domain: string, signal?: AbortSignal): Promise<string[]> {
  const timeout = AbortSignal.timeout(25_000);
  const response = await fetch(
    `https://crt.sh/?q=${encodeURIComponent("%." + domain)}&output=json`,
    { headers: HEADERS, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }
  );
  if (!response.ok) throw new Error(`crt.sh returned ${response.status}`);
  const certificates: { name_value?: string }[] = await response.json();
  return parseCertificateNames(certificates);
}

export function parseCertificateNames(certificates: { name_value?: string }[]): string[] {
  const names = certificates.flatMap((c) => (c.name_value ?? "").split("\n"));
  return [
    ...new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n && !n.includes("*"))),
  ];
}

export async function waybackUrls(name: string, signal?: AbortSignal): Promise<string[]> {
  const timeout = AbortSignal.timeout(5_000);
  const response = await fetch(
    `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(name)}/*&output=json&fl=original&collapse=urlkey&limit=50`,
    { headers: HEADERS, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }
  );
  if (!response.ok) throw new Error(`archive.org returned ${response.status}`);
  const rows: string[][] = await response.json();
  return rows.slice(1).map(([url]) => url);
}
