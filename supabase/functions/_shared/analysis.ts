import { RequestError } from "./http.ts";

export interface AnalysisResult {
  riskLevel: string;
  summary: string;
  findings: { type: string; severity: string; description: string; subdomains: string[] }[];
  recommendations: string[];
}

/** Refuses a reply that does not have the expected shape instead of filling in a rating. */
export function parseAnalysis(response: string): AnalysisResult {
  try {
    const data = JSON.parse(response.match(/\{[\s\S]*\}/)?.[0] ?? "");
    if (
      ["low", "medium", "high", "critical"].includes(data.riskLevel) &&
      typeof data.summary === "string" &&
      Array.isArray(data.findings)
    ) {
      return {
        ...data,
        recommendations: Array.isArray(data.recommendations) ? data.recommendations : [],
      };
    }
  } catch {
    // Reported below.
  }
  throw new RequestError("The AI service returned an unusable answer. Please try again.", 502);
}
