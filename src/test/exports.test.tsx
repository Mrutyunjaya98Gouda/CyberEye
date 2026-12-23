import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportPanel } from "@/components/dashboard/ExportPanel";
import { ReportGenerator } from "@/components/dashboard/ReportGenerator";
import { csvCell } from "@/lib/escape";
import type { ScanResult, Subdomain } from "@/types/subdomain";

// A scanned site chooses its own headers, so it can try to attack whoever opens the export.
const hostile: Subdomain = {
  id: "1",
  name: "www.example.com",
  status: "active",
  ipAddresses: ["8.8.8.8"],
  httpStatus: null,
  httpsStatus: 200,
  technologies: ["<img src=x onerror=alert(1)>", "a|b"],
  server: '=HYPERLINK("http://evil.example","x")',
  cloudProvider: null,
  riskScore: 10,
  isAnomaly: false,
  anomalyReason: null,
  takeoverVulnerable: false,
  takeoverType: null,
  takeoverEvidence: null,
  cnameRecord: null,
  dnsRecords: {},
  firstSeen: "2026-01-01",
  lastSeen: "2026-01-01",
  waybackUrls: [],
};

let saved: Blob[] = [];
const text = () =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(saved[0]);
  });

describe("exports treat scanned text as hostile", () => {
  beforeEach(() => {
    saved = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved.push(blob);
      return "blob:x";
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("HTML report contains no markup from the scanned site", async () => {
    render(
      <ReportGenerator
        scanResult={{ targetDomain: "example.com" } as ScanResult}
        subdomains={[hostile]}
      />
    );
    fireEvent.click(screen.getByText("Generate Report"));
    fireEvent.click(screen.getByText("HTML"));
    const html = await text();
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("CSV never starts a cell with a formula", async () => {
    render(<ExportPanel subdomains={[hostile]} targetDomain="example.com" />);
    fireEvent.click(screen.getByText("CSV"));
    expect(await text()).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    for (const start of ["=", "+", "-", "@", "\t=", " =", "\r="]) {
      expect(csvCell(`${start}1`).replace(/^"/, "")).toMatch(/^'/);
    }
    expect(csvCell("nginx/1.2")).toBe("nginx/1.2");
  });

  it("Markdown report keeps scanned text inside its table cell", async () => {
    render(<ExportPanel subdomains={[hostile]} targetDomain="example.com" />);
    fireEvent.click(screen.getByText("Report"));
    const md = await text();
    expect(md).not.toContain("<img");
    expect(md).toContain("a\\|b");
  });
});
