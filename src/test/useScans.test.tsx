import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useScans } from "@/hooks/useScans";

const mocks = vi.hoisted(() => ({
  requestScan: vi.fn(),
  fetchActiveScan: vi.fn(),
  rpc: vi.fn(),
  callFunction: vi.fn(),
  fetchScan: vi.fn(),
  fetchScanResult: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "user-a" } }) }));
vi.mock("@/lib/scans", () => mocks);
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));

const running = { status: "running", progress: 40, stage: "Looking up names" };
const completed = {
  status: "completed",
  progress: 100,
  stage: "Done",
  is_partial: false,
  error_message: null,
};

async function start(domain = "example.com") {
  const view = renderHook(() => useScans());
  let scan!: Promise<void>;
  await act(async () => {
    scan = view.result.current.startScan(domain);
  });
  return { ...view, scan };
}
const tick = (ms = 2_000) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useScans", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    sessionStorage.clear();
    mocks.requestScan.mockResolvedValue("scan-1");
    mocks.fetchActiveScan.mockResolvedValue(null);
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.callFunction.mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  it("shows an error and no findings when the server cannot be reached", async () => {
    mocks.requestScan.mockRejectedValue(new Error("Failed to fetch"));
    const { result } = await start();
    await tick(60_000);
    expect(result.current.scanResult).toBeNull();
    expect(result.current.isScanning).toBe(false);
    expect(mocks.toast.error).toHaveBeenCalledWith("Scan failed: Failed to fetch");
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("shows no findings when the server refuses the scan", async () => {
    mocks.requestScan.mockRejectedValue(new Error("You have reached the limit"));
    const { result } = await start();
    await tick();
    expect(result.current.scanResult).toBeNull();
    expect(mocks.callFunction).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("the limit"));
  });

  it("keeps a waiting scan when no worker can be reached, and wakes one again", async () => {
    mocks.callFunction.mockRejectedValue(new Error("offline"));
    mocks.fetchScan.mockResolvedValue({ status: "pending", progress: 0, stage: "Waiting" });
    const { result } = await start();
    await tick(60_000);
    expect(result.current.isScanning).toBe(true);
    expect(mocks.callFunction).toHaveBeenCalledTimes(4);
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("shows a scan that went on while the page was closed", async () => {
    mocks.fetchActiveScan.mockResolvedValue({ id: "scan-9" });
    mocks.fetchScan.mockResolvedValue(running);
    const { result } = renderHook(() => useScans());
    await tick();
    expect(mocks.requestScan).not.toHaveBeenCalled();
    expect(mocks.fetchScan).toHaveBeenCalledWith("scan-9");
    expect(result.current.scanProgress).toBe(40);
  });

  it("shows the result of a scan that ended while the page was loading again", async () => {
    mocks.fetchScan.mockResolvedValue(running);
    const { unmount } = await start();
    unmount();
    await tick(10_000);
    // The server has nothing that is waiting or running any more.
    mocks.fetchScan.mockResolvedValue(completed);
    mocks.fetchScanResult.mockResolvedValue({ id: "scan-1", totalSubdomains: 3 });
    const { result, unmount: leave } = renderHook(() => useScans());
    await tick();
    expect(result.current.scanResult).toEqual({ id: "scan-1", totalSubdomains: 3 });
    // Shown once, and not again on every later visit.
    leave();
    mocks.fetchScan.mockClear();
    renderHook(() => useScans());
    await tick();
    expect(mocks.fetchScan).not.toHaveBeenCalled();
  });

  it("shows the scan that was chosen last, not the one that arrived last", async () => {
    let first!: (value: unknown) => void;
    mocks.fetchScanResult.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    mocks.fetchScanResult.mockResolvedValueOnce({ id: "second" });
    const { result } = renderHook(() => useScans());
    await act(async () => {
      const slow = result.current.loadPreviousScan("first");
      await result.current.loadPreviousScan("second");
      first({ id: "first" });
      await slow;
    });
    expect(result.current.scanResult).toEqual({ id: "second" });
  });

  it("follows a slow scan with the server's own progress, then shows its result", async () => {
    mocks.fetchScan.mockResolvedValue(running);
    mocks.fetchScanResult.mockResolvedValue({ id: "scan-1", totalSubdomains: 3 });
    const { result } = await start();
    expect(mocks.requestScan).toHaveBeenCalledWith("example.com", {});
    await tick(20_000);
    expect(result.current.isScanning).toBe(true);
    expect(result.current.scanProgress).toBe(40);
    expect(result.current.scanResult).toBeNull();
    mocks.fetchScan.mockResolvedValue(completed);
    await tick();
    expect(result.current.scanResult).toEqual({ id: "scan-1", totalSubdomains: 3 });
    expect(result.current.isScanning).toBe(false);
  });

  it("says when a result is incomplete", async () => {
    mocks.fetchScan.mockResolvedValue({
      ...completed,
      is_partial: true,
      error_message: "The time limit was reached.",
    });
    mocks.fetchScanResult.mockResolvedValue({ totalSubdomains: 3 });
    await start();
    await tick();
    expect(mocks.toast.warning).toHaveBeenCalledWith(expect.stringContaining("time limit"));
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it("reports a scan that failed on the server", async () => {
    mocks.fetchScan.mockResolvedValue({ status: "failed", error_message: "DNS is down." });
    const { result } = await start();
    await tick();
    expect(result.current.scanResult).toBeNull();
    expect(mocks.toast.error).toHaveBeenCalledWith("Scan failed: DNS is down.");
  });

  it("stops the scan on the server and ignores what arrives afterwards", async () => {
    mocks.fetchScan.mockResolvedValue(running);
    const { result } = await start();
    await tick();
    await act(() => result.current.stopScan());
    expect(mocks.rpc).toHaveBeenCalledWith("cancel_scan", { p_scan_id: "scan-1" });
    mocks.fetchScan.mockResolvedValue(completed);
    await tick(10_000);
    expect(mocks.fetchScanResult).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("does not start a scan that was stopped before the server answered", async () => {
    let answer!: (value: unknown) => void;
    mocks.requestScan.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result, scan } = await start();
    await act(() => result.current.stopScan());
    await act(async () => {
      answer("scan-1");
      await scan;
    });
    expect(mocks.callFunction).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("cancel_scan", { p_scan_id: "scan-1" });
    expect(result.current.isScanning).toBe(false);
  });
});
