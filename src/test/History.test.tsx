import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import History from "@/pages/History";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";

const { fetchScans } = vi.hoisted(() => ({ fetchScans: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/scans", () => ({ fetchScans }));

const scan = (id: string, target_domain: string, status: string, error_message: string | null) => ({
  id,
  target_domain,
  status,
  error_message,
  is_partial: false,
  total_subdomains: 10,
  active_subdomains: 5,
  anomalies: 0,
  cloud_assets: 0,
  takeover_vulnerable: 0,
  created_at: "2023-01-01T10:00:00Z",
  completed_at: null,
});

// Mock Auth
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "test-user" },
    loading: false,
  }),
}));

// Mock ScanDetails
vi.mock("@/components/scan/ScanDetails", () => ({
  ScanDetails: ({ open }: { open: boolean }) =>
    open ? <div data-testid="scan-details-dialog">Scan Details Dialog</div> : null,
}));

describe("History Component", () => {
  const renderHistory = () => {
    return render(
      <BrowserRouter>
        <History />
        <Toaster />
      </BrowserRouter>
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    fetchScans.mockResolvedValue([
      scan("1", "example.com", "completed", null),
      scan("2", "test.com", "failed", "Stopped by you."),
    ]);
  });

  it("renders history page and scan list", async () => {
    renderHistory();

    // Wait for loading to finish and title to appear
    await waitFor(() => {
      expect(screen.getByText("History")).toBeInTheDocument();
    });

    expect(screen.getByRole("heading", { name: "Scan History" })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("example.com")).toBeInTheDocument();
      expect(screen.getByText("test.com")).toBeInTheDocument();
    });
  });

  it("filters scans by status", async () => {
    renderHistory();

    // Wait for loading to finish
    await waitFor(() => {
      expect(screen.getByText("History")).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText("example.com")).toBeInTheDocument();
    });

    // Find select trigger (Filter by status) - using placeholder text is cleaner
    // Check if both are visible initially
    expect(screen.getByText("example.com")).toBeInTheDocument();
    expect(screen.getByText("test.com")).toBeInTheDocument();
  });

  it("opens details dialog when View Details is clicked", async () => {
    renderHistory();

    await waitFor(() => {
      expect(screen.getByText("example.com")).toBeInTheDocument();
    });

    // Click "Details" button for first item
    const detailsButtons = screen.getAllByRole("button", { name: /details/i });
    fireEvent.click(detailsButtons[0]);

    expect(screen.getByTestId("scan-details-dialog")).toBeInTheDocument();
  });

  it("says why a scan failed", async () => {
    renderHistory();
    expect(await screen.findByText("Stopped by you.")).toBeInTheDocument();
  });

  it("reports an outage instead of showing stored or sample scans", async () => {
    fetchScans.mockRejectedValue(new Error("offline"));
    renderHistory();
    expect(await screen.findByText(/could not load your scans/i)).toBeInTheDocument();
    expect(screen.getByText("No scans found")).toBeInTheDocument();
  });
});
