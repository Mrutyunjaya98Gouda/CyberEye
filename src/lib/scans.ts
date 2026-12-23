import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { ScanOptions, ScanResult, Subdomain } from "@/types/subdomain";

export type ScanRow = Database["public"]["Tables"]["scans"]["Row"];
type SubdomainRow = Database["public"]["Tables"]["subdomains"]["Row"];

export type DomainRow = Database["public"]["Tables"]["domains"]["Row"];

const PAGE_SIZE = 1000;

const REQUEST_ERRORS: Record<string, string> = {
  not_signed_in: "Please sign in again.",
  domain_not_verified: "Prove that you control this domain first, on the Domains page.",
  too_many_waiting: "You already have three scans waiting or running.",
  quota_exceeded: "You have reached the limit of 10 scans an hour. Please try again later.",
};

export function toSubdomain(row: SubdomainRow): Subdomain {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    ipAddresses: row.ip_addresses ?? [],
    httpStatus: row.http_status,
    httpsStatus: row.https_status,
    technologies: row.technologies ?? [],
    server: row.server,
    cloudProvider: row.cloud_provider as Subdomain["cloudProvider"],
    riskScore: row.risk_score ?? 0,
    isAnomaly: row.is_anomaly ?? false,
    anomalyReason: row.anomaly_reason,
    takeoverVulnerable: row.takeover_vulnerable ?? false,
    takeoverType: row.takeover_type,
    takeoverEvidence: row.takeover_evidence,
    cnameRecord: row.cname_record,
    dnsRecords: (row.dns_records ?? {}) as Subdomain["dnsRecords"],
    firstSeen: row.first_seen ?? row.created_at,
    lastSeen: row.last_seen ?? row.created_at,
    waybackUrls: row.wayback_urls ?? [],
  };
}

/** The server returns at most 1,000 rows at a time, so larger scans need several requests. */
export async function fetchSubdomains(scanId: string): Promise<Subdomain[]> {
  const rows: SubdomainRow[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from("subdomains")
      .select("*")
      .eq("scan_id", scanId)
      .order("risk_score", { ascending: false })
      .order("id")
      .range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows.map(toSubdomain);
  }
}

export async function fetchScan(scanId: string): Promise<ScanRow> {
  const { data, error } = await supabase.from("scans").select("*").eq("id", scanId).single();
  if (error) throw new Error(error.message);
  return data;
}

export async function fetchScanResult(scanId: string): Promise<ScanResult> {
  const [scan, subdomains] = await Promise.all([fetchScan(scanId), fetchSubdomains(scanId)]);
  return {
    id: scan.id,
    targetDomain: scan.target_domain,
    status: scan.status,
    totalSubdomains: scan.total_subdomains ?? 0,
    activeSubdomains: scan.active_subdomains ?? 0,
    anomalies: scan.anomalies ?? 0,
    cloudAssets: scan.cloud_assets ?? 0,
    takeoverVulnerable: scan.takeover_vulnerable ?? 0,
    subdomains,
    incomplete: scan.is_partial,
    notes: scan.error_message,
    scanStarted: scan.started_at ?? scan.created_at,
    scanCompleted: scan.completed_at,
  };
}

export async function fetchScans(options: { completedOnly?: boolean; limit?: number } = {}) {
  let query = supabase.from("scans").select("*").order("created_at", { ascending: false });
  if (options.completedOnly) query = query.eq("status", "completed");
  if (options.limit) query = query.limit(options.limit);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

export async function fetchDomains(): Promise<DomainRow[]> {
  const { data, error } = await supabase.from("domains").select("*").order("name");
  if (error) throw new Error(error.message);
  return data;
}

/** Puts a scan into the queue and returns its ID. */
export async function requestScan(domain: string, options: ScanOptions): Promise<string> {
  const { data, error } = await supabase.rpc("request_scan", {
    p_domain: domain,
    p_options: { ...options },
  });
  if (error) throw new Error(REQUEST_ERRORS[error.message] ?? error.message);
  return data;
}

/** The scan that is waiting or running, if there is one. */
export async function fetchActiveScan(): Promise<ScanRow | null> {
  const { data, error } = await supabase
    .from("scans")
    .select("*")
    .in("status", ["pending", "running"])
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Calls a server function and turns its error reply into a readable message. */
export async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data as T;
  const response: unknown = (error as { context?: unknown }).context;
  if (response instanceof Response) {
    const reply = await response.json().catch(() => null);
    if (typeof reply?.error === "string") throw new Error(reply.error);
  }
  throw new Error("The server could not be reached. Please try again later.");
}
