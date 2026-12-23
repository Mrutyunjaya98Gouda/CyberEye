import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

const scan = {
  targetDomain: "example.com",
  subdomains: [hostile],
  incomplete: false,
  notes: null,
} as unknown as ScanResult;

let saved: Blob[] = [];
// Outside a browser, the library writes the file into the current folder.
vi.mock("jspdf", async (original) => {
  const { default: RealPdf } = await original<typeof import("jspdf")>();
  return {
    default: function () {
      const pdf = new RealPdf();
      return Object.assign(pdf, { save: () => saved.push(pdf.output("blob")) });
    },
  };
});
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
    render(<ReportGenerator scanResult={scan} />);
    fireEvent.click(screen.getByText("Generate Report"));
    fireEvent.click(screen.getByText("HTML"));
    const html = await text();
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("CSV never starts a cell with a formula", async () => {
    render(<ExportPanel subdomains={[hostile]} scanResult={scan} />);
    fireEvent.click(screen.getByText("CSV"));
    expect(await text()).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    for (const start of ["=", "+", "-", "@", "\t=", " =", "\r="]) {
      expect(csvCell(`${start}1`).replace(/^"/, "")).toMatch(/^'/);
    }
    expect(csvCell("nginx/1.2")).toBe("nginx/1.2");
  });

  it("Markdown report keeps scanned text inside its table cell", async () => {
    render(<ExportPanel subdomains={[hostile]} scanResult={scan} />);
    fireEvent.click(screen.getByText("Report"));
    const md = await text();
    expect(md).not.toContain("<img");
    expect(md).toContain("a\\|b");
  });
});

describe("files say what is missing in them", () => {
  const partial = { ...scan, incomplete: true, notes: "3 DNS lookups failed." };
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

  it("the HTML report of an incomplete scan says so", async () => {
    render(<ReportGenerator scanResult={partial} />);
    fireEvent.click(screen.getByText("Generate Report"));
    fireEvent.click(screen.getByText("HTML"));
    expect(await text()).toContain("This scan is incomplete. 3 DNS lookups failed.");
  });

  it("the Markdown report names the filter and the missing checks", async () => {
    const other = { ...hostile, id: "2", name: "other.example.com" };
    render(
      <ExportPanel
        subdomains={[hostile]}
        scanResult={{ ...partial, subdomains: [hostile, other] }}
      />
    );
    fireEvent.click(screen.getByText("Report"));
    const md = await text();
    expect(md).toContain("**Filtered:** 1 of 2 names");
    expect(md).toContain("**Incomplete scan:** 3 DNS lookups failed.");
  });

  it("the PDF report leaves no takeover risk out", async () => {
    const subdomains = Array.from({ length: 30 }, (_, i) => ({
      ...hostile,
      id: String(i),
      name: `risk${i}.example.com`,
      takeoverVulnerable: true,
      takeoverType: "Azure",
      takeoverEvidence: `evidence-${i}-end`,
    }));
    render(<ReportGenerator scanResult={{ ...partial, subdomains }} />);
    fireEvent.click(screen.getByText("Generate Report"));
    fireEvent.click(screen.getByText("PDF"));
    await waitFor(() => expect(saved).toHaveLength(1));
    const pdf = await text();
    for (let i = 0; i < 30; i++) expect(pdf).toContain(`evidence-${i}-end`);
    expect(pdf).toContain("This scan is incomplete.");
  });
});
