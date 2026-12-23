import { isSubdomainOf, isValidDomain, normaliseDomain } from "../_shared/addresses.ts";
import { parseAnalysis, type AnalysisResult } from "../_shared/analysis.ts";
import { serviceClient } from "../_shared/client.ts";
import { json, readJson, RequestError, requireUser, serve } from "../_shared/http.ts";
import { log } from "../_shared/log.ts";

const HOURLY_LIMIT = 20;

const client = serviceClient();

const AI_URL = Deno.env.get("AI_API_URL") ?? "https://api.openai.com/v1/chat/completions";
const AI_MODEL = Deno.env.get("AI_MODEL") ?? "gpt-4o-mini";

async function callAI(prompt: string, systemPrompt: string): Promise<string> {
  const apiKey = Deno.env.get("OPENAI_API_KEY");

  if (!apiKey) {
    throw new RequestError("The AI assistant is not set up on this server.", 503);
  }

  const response = await fetch(AI_URL, {
    method: "POST",
    signal: AbortSignal.timeout(45_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: AI_MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt },
      ],
      max_tokens: 2000,
      temperature: 0.7,
    }),
  });

  if (!response.ok) {
    log("error", "ai.failed", { status: response.status });
    throw new RequestError("The AI service is unavailable. Please try again later.", 502);
  }

  const data = await response.json();
  return data.choices[0]?.message?.content || "";
}

async function predictSubdomains(domain: string, existing: string[]): Promise<string[]> {
  const systemPrompt = `You are a cybersecurity expert specializing in subdomain enumeration and attack surface reconnaissance. 
Your task is to predict likely subdomain names for a given domain based on common patterns, industry standards, and your knowledge of typical infrastructure setups.

Rules:
- Only output valid subdomain prefixes, one per line
- Do not include the domain itself
- Focus on realistic, commonly used subdomain patterns
- Consider the domain's likely industry/purpose
- Output between 20-50 predictions
- Do not include explanations, just the subdomain prefixes`;

  const existingPrefixes = existing.map((s) => s.replace(`.${domain}`, "")).slice(0, 20);

  const prompt = `Domain: ${domain}

Already discovered subdomains:
${existingPrefixes.join("\n")}

Based on this domain and the patterns in existing subdomains, predict additional likely subdomain prefixes that might exist. Consider:
1. Common naming conventions (api-v2, staging-new, etc.)
2. Department names (hr, finance, legal)
3. Environment patterns (dev, prod, staging)
4. Service patterns (auth, sso, login)
5. Infrastructure patterns (vpn, proxy, gateway)

Output only the subdomain prefixes, one per line:`;

  const response = await callAI(prompt, systemPrompt);

  // Parse the response to extract subdomain predictions
  const predictions = response
    .split("\n")
    .map((line) => line.trim().toLowerCase())
    .filter((line) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(line))
    .filter((line) => !existing.some((e) => e.startsWith(line + ".")))
    .slice(0, 50);

  return predictions;
}

async function analyzeSubdomains(domain: string, subdomains: string[]): Promise<AnalysisResult> {
  const systemPrompt = `You are a senior penetration tester and attack surface analyst. 
Analyze the provided subdomain list and provide security insights.

Output format must be valid JSON with this structure:
{
  "riskLevel": "low|medium|high|critical",
  "summary": "Brief overall assessment",
  "findings": [
    {
      "type": "category",
      "severity": "info|low|medium|high|critical",
      "description": "finding description",
      "subdomains": ["affected", "subdomains"]
    }
  ],
  "recommendations": ["actionable recommendations"]
}`;

  const prompt = `Analyze the attack surface for domain: ${domain}

Discovered subdomains:
${subdomains.slice(0, 100).join("\n")}

Provide a security analysis including:
1. Overall risk assessment
2. Notable patterns or concerns
3. Potential security issues
4. Recommendations for security hardening`;

  const response = await callAI(prompt, systemPrompt);

  return parseAnalysis(response);
}

async function getRecommendations(domain: string, subdomains: string[]): Promise<string[]> {
  const systemPrompt = `You are a cybersecurity consultant. Provide brief, actionable security recommendations based on the subdomain landscape.
Output only the recommendations as a numbered list, one per line.`;

  const prompt = `Domain: ${domain}
Total subdomains: ${subdomains.length}

Sample subdomains:
${subdomains.slice(0, 30).join("\n")}

Provide 5-10 specific, actionable security recommendations based on this attack surface:`;

  const response = await callAI(prompt, systemPrompt);

  return response
    .split("\n")
    .map((line) => line.replace(/^\d+[.)\s]*/, "").trim())
    .filter((line) => line.length > 10)
    .slice(0, 10);
}

Deno.serve(
  serve("POST", async (req) => {
    const userId = await requireUser(req, client);
    const body = await readJson(req);
    const domain = normaliseDomain(String(body.domain ?? ""));
    const check = isValidDomain(domain);
    if (!check.valid) throw new RequestError(check.error!, 400);
    const proof = await client
      .from("domains")
      .select("id")
      .eq("user_id", userId)
      .eq("name", domain)
      .not("verified_at", "is", null)
      .maybeSingle();
    if (proof.error) throw new Error(`domains: ${proof.error.message}`);
    if (!proof.data) throw new RequestError("Verify this domain first.", 403);
    // Only real names of this domain reach the prompt, so it cannot carry other instructions.
    const existing = (Array.isArray(body.existingSubdomains) ? body.existingSubdomains : [])
      .filter((n): n is string => typeof n === "string")
      .map(normaliseDomain)
      .filter((n) => isSubdomainOf(n, domain) && isValidDomain(n).valid);

    const actions = {
      predict: async () => ({ predictions: await predictSubdomains(domain, existing) }),
      analyze: () => analyzeSubdomains(domain, existing),
      recommend: async () => ({ recommendations: await getRecommendations(domain, existing) }),
    };
    const type = String(body.type ?? "predict");
    if (!Object.hasOwn(actions, type)) {
      throw new RequestError("Invalid type. Use 'predict', 'analyze' or 'recommend'.", 400);
    }

    const { data: allowed, error } = await client.rpc("consume_quota", {
      p_user_id: userId,
      p_kind: "ai",
      p_limit: HOURLY_LIMIT,
      p_window: "1 hour",
    });
    if (error) throw new Error(`consume_quota: ${error.message}`);
    if (!allowed) throw new RequestError("You have reached the hourly AI limit.", 429);

    return json(await actions[type as keyof typeof actions]());
  })
);
