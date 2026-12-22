import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { callFunction, fetchScan, fetchScanResult } from "@/lib/scans";
import type { ScanOptions, ScanResult } from "@/types/subdomain";
import { useAuth } from "./useAuth";

const POLL_MS = 2_000;
const MAX_POLL_ERRORS = 5;
const GIVE_UP_MS = 6 * 60_000;

const DEFAULT_OPTIONS: ScanOptions = {
  ctLogs: true,
  dnsBruteforce: true,
  httpProbe: true,
  techFingerprint: true,
  takeoverCheck: true,
};

const message = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function cleanDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
}

/** Every result comes from the server. If the server fails, the scan fails. */
export function useScans() {
  const { user } = useAuth();
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [currentTask, setCurrentTask] = useState("");
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  // The scan this page is following. Anything that arrives for another one is ignored.
  const activeScan = useRef<string | null>(null);
  // Changes when a scan starts or stops, so a start that is still waiting for the server notices.
  const run = useRef(0);

  useEffect(
    () => () => {
      activeScan.current = null;
      run.current++;
    },
    []
  );

  const reset = useCallback(() => {
    activeScan.current = null;
    run.current++;
    setIsScanning(false);
    setScanProgress(0);
    setCurrentTask("");
  }, []);

  const followScan = async (scanId: string) => {
    const giveUpAt = Date.now() + GIVE_UP_MS;
    let errors = 0;
    while (activeScan.current === scanId) {
      await wait(POLL_MS);
      if (activeScan.current !== scanId) return;
      let scan;
      try {
        scan = await fetchScan(scanId);
        errors = 0;
      } catch (error) {
        if (++errors >= MAX_POLL_ERRORS) throw error;
        continue;
      }
      if (activeScan.current !== scanId) return;
      setScanProgress(scan.progress);
      setCurrentTask(scan.stage ?? "");
      if (scan.status === "failed") throw new Error(scan.error_message ?? "The scan failed.");
      if (scan.status === "completed") {
        const result = await fetchScanResult(scanId);
        if (activeScan.current !== scanId) return;
        setScanResult(result);
        const found = `Found ${result.totalSubdomains} subdomains.`;
        if (scan.is_partial) {
          toast.warning(`Scan finished early. ${found} ${scan.error_message ?? ""}`);
        } else {
          toast.success(`Scan completed. ${found}`, {
            description: scan.error_message ?? undefined,
          });
        }
        return;
      }
      if (Date.now() > giveUpAt) {
        throw new Error("The scan is taking too long. Check History later for its result.");
      }
    }
  };

  const startScan = async (input: string, options: ScanOptions = DEFAULT_OPTIONS) => {
    if (!user) {
      toast.error("Please sign in to start a scan");
      return;
    }
    const domain = cleanDomain(input);
    if (!domain) {
      toast.error("Please enter a valid domain");
      return;
    }

    const thisRun = ++run.current;
    setIsScanning(true);
    setScanProgress(0);
    setCurrentTask("Starting");
    setScanResult(null);
    try {
      const { data, error } = await supabase
        .from("scans")
        .insert({
          user_id: user.id,
          target_domain: domain,
          scan_options: options as unknown as Record<string, boolean>,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      const scanId = data.id;
      if (run.current !== thisRun) {
        // Stopped before the server answered, so the scan must not start.
        await supabase.from("scans").delete().eq("id", scanId).eq("status", "pending");
        return;
      }
      activeScan.current = scanId;
      try {
        await callFunction("subdomain-scan", { scanId, options });
      } catch (error) {
        // The scan never started, so do not leave it in the history as pending.
        await supabase.from("scans").delete().eq("id", scanId).eq("status", "pending");
        throw error;
      }
      await followScan(scanId);
    } catch (error) {
      if (run.current === thisRun) toast.error(`Scan failed: ${message(error)}`);
    } finally {
      if (run.current === thisRun) reset();
    }
  };

  const stopScan = useCallback(async () => {
    const scanId = activeScan.current;
    reset();
    if (!scanId) {
      toast.info("Scan stopped");
      return;
    }
    const { error } = await supabase.rpc("cancel_scan", { p_scan_id: scanId });
    if (error) toast.error("Could not stop the scan on the server.");
    else toast.info("Scan stopped");
  }, [reset]);

  const loadPreviousScan = useCallback(async (scanId: string) => {
    try {
      setScanResult(await fetchScanResult(scanId));
    } catch (error) {
      toast.error(`Could not load the scan: ${message(error)}`);
    }
  }, []);

  const clearResults = useCallback(() => setScanResult(null), []);

  return {
    isScanning,
    scanProgress,
    currentTask,
    scanResult,
    startScan,
    stopScan,
    loadPreviousScan,
    clearResults,
  };
}
