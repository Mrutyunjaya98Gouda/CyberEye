import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  callFunction,
  fetchActiveScan,
  fetchScan,
  fetchScanResult,
  requestScan,
} from "@/lib/scans";
import type { ScanOptions, ScanResult } from "@/types/subdomain";
import { useAuth } from "./useAuth";

const POLL_MS = 2_000;
const WAKE_EVERY_POLLS = 10;
const MAX_POLL_ERRORS = 5;

const message = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// The scan is in the queue already, so it starts later even if this call fails.
const wakeWorker = () => callFunction("scan-worker", {}).catch(() => {});

/**
 * The scan that this tab is following, kept over a reload. Without it, a scan that ends
 * while the page loads would be neither running nor shown.
 */
const following = {
  key: (userId: string) => `cybereye.following.${userId}`,
  get: (userId: string) => sessionStorage.getItem(following.key(userId)),
  set: (userId: string, scanId: string) => sessionStorage.setItem(following.key(userId), scanId),
  clear: (userId: string) => sessionStorage.removeItem(following.key(userId)),
};

/** Every result comes from the server. If the server fails, the scan fails. */
export function useScans() {
  const { user } = useAuth();
  const userId = user?.id;
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [currentTask, setCurrentTask] = useState("");
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  // The scan this page is following. Anything that arrives for another one is ignored.
  const activeScan = useRef<string | null>(null);
  // Changes when a scan starts or stops, so a start that is still waiting for the server notices.
  const run = useRef(0);
  const load = useRef(0);

  const reset = useCallback(() => {
    activeScan.current = null;
    run.current++;
    setIsScanning(false);
    setScanProgress(0);
    setCurrentTask("");
  }, []);

  const followScan = useCallback(async (scanId: string) => {
    activeScan.current = scanId;
    let errors = 0;
    for (let poll = 1; activeScan.current === scanId; poll++) {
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
      if (scan.status === "pending" && poll % WAKE_EVERY_POLLS === 0) void wakeWorker();
      if (scan.status === "failed") throw new Error(scan.error_message ?? "The scan failed.");
      if (scan.status === "completed") {
        const result = await fetchScanResult(scanId);
        if (activeScan.current !== scanId) return;
        setScanResult(result);
        const found = `Found ${result.totalSubdomains} names.`;
        if (scan.is_partial) {
          toast.warning(`The scan is incomplete. ${found} ${scan.error_message ?? ""}`);
        } else {
          toast.success(`Scan completed. ${found}`, {
            description: scan.error_message ?? undefined,
          });
        }
        return;
      }
    }
  }, []);

  /** Runs a step that leads to a scan and shows its progress until it ends. */
  const track = useCallback(
    async (start: () => Promise<string | null>) => {
      const thisRun = ++run.current;
      setIsScanning(true);
      setScanProgress(0);
      setCurrentTask("Starting");
      setScanResult(null);
      try {
        const scanId = await start();
        if (!scanId) return;
        if (run.current !== thisRun) {
          // Stopped before the server answered.
          await supabase.rpc("cancel_scan", { p_scan_id: scanId });
          return;
        }
        if (userId) following.set(userId, scanId);
        void wakeWorker();
        await followScan(scanId);
      } catch (error) {
        if (run.current === thisRun) toast.error(`Scan failed: ${message(error)}`);
      } finally {
        // Not when the page was left, so that the next one can go on.
        if (run.current === thisRun) {
          if (userId) following.clear(userId);
          reset();
        }
      }
    },
    [followScan, reset, userId]
  );

  // A scan goes on without this page, so show one that is still waiting or running.
  useEffect(() => {
    if (!userId) return;
    let left = false;
    fetchActiveScan()
      .then((scan) => {
        const scanId = scan?.id ?? following.get(userId);
        if (scanId && !left && activeScan.current === null) {
          void track(() => Promise.resolve(scanId));
        }
      })
      .catch(() => {});
    return () => {
      left = true;
      activeScan.current = null;
      // A counter and not an element, so its newest value is the right one here.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      run.current++;
    };
  }, [userId, track]);

  const startScan = async (domain: string, options: ScanOptions = {}) => {
    if (!user) {
      toast.error("Please sign in to start a scan");
      return;
    }
    await track(() => requestScan(domain, options));
  };

  const stopScan = useCallback(async () => {
    const scanId = activeScan.current;
    if (userId) following.clear(userId);
    reset();
    if (!scanId) {
      toast.info("Scan stopped");
      return;
    }
    const { error } = await supabase.rpc("cancel_scan", { p_scan_id: scanId });
    if (error) toast.error("Could not stop the scan on the server.");
    else toast.info("Scan stopped");
  }, [reset, userId]);

  const loadPreviousScan = useCallback(async (scanId: string) => {
    const thisLoad = ++load.current;
    try {
      const result = await fetchScanResult(scanId);
      // Another one was chosen while this one was on its way.
      if (load.current === thisLoad) setScanResult(result);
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
