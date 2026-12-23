// Public data sources used by a scan. All throw when they are unavailable.
const MAX_BYTES = 20 * 1024 * 1024;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Reads JSON, but never more than a function with 256 MB of memory can hold. */
async function readJson(url: string, ms: number, signal?: AbortSignal, get: Fetch = fetch) {
  const timeout = AbortSignal.timeout(ms);
  const response = await get(url, {
    headers: { "User-Agent": "CyberEye/3.0" },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const host = new URL(url).hostname;
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`${host} returned ${response.status}`);
  }
  let size = 0;
  const limited = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        size += chunk.length;
        if (size > MAX_BYTES) out.error(new Error(`${host} sent too much data`));
        else out.enqueue(chunk);
      },
    })
  );
  return await new Response(limited).json();
}

/** Asks crt.sh, and Cert Spotter if crt.sh does not answer, which is common. */
export async function certificateNames(
  domain: string,
  signal?: AbortSignal,
  get?: Fetch
): Promise<string[]> {
  const name = encodeURIComponent(domain);
  try {
    return parseCertificateNames(
      await readJson(`https://crt.sh/?q=%25.${name}&output=json`, 25_000, signal, get)
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    // Without an account this returns the first page, which is enough for most domains.
    const issued: { dns_names?: string[] }[] = await readJson(
      `https://api.certspotter.com/v1/issuances?domain=${name}&include_subdomains=true&expand=dns_names`,
      10_000,
      signal,
      get
    );
    return parseCertificateNames(issued.map((i) => ({ name_value: i.dns_names?.join("\n") })));
  }
}

export function parseCertificateNames(certificates: { name_value?: string }[]): string[] {
  const names = certificates.flatMap((c) => (c.name_value ?? "").split("\n"));
  return [
    ...new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n && !n.includes("*"))),
  ];
}

export async function waybackUrls(
  name: string,
  signal?: AbortSignal,
  get?: Fetch
): Promise<string[]> {
  const rows: string[][] = await readJson(
    `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(name)}/*&output=json&fl=original&collapse=urlkey&limit=50`,
    5_000,
    signal,
    get
  );
  return rows.slice(1).map(([url]) => url);
}
