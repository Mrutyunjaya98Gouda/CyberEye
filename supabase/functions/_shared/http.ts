// Request handling shared by the functions.
import { log, reason } from "./log.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** An error whose message is safe to show to the caller. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export interface AuthClient {
  auth: {
    getUser(token: string): Promise<{ data: { user: { id: string } | null }; error: unknown }>;
  };
}

/**
 * Returns the signed-in user. The project's public key is itself a valid token
 * for the platform's own check, so the user must be looked up here.
 */
export async function requireUser(req: Request, client: AuthClient): Promise<string> {
  const token = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!token) throw new RequestError("Please sign in.", 401);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new RequestError("Please sign in again.", 401);
  return data.user.id;
}

export async function readJson(
  req: Request,
  maxBytes = 64 * 1024
): Promise<Record<string, unknown>> {
  // Counted while reading, so that a huge request never fills the memory.
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new RequestError("The request is too large.", 413);
    chunks.push(chunk);
  }
  const text = await new Blob(chunks as BlobPart[]).text();
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
    // Reported below.
  }
  throw new RequestError("The request is not valid JSON.", 400);
}

export function errorResponse(error: unknown): Response {
  if (error instanceof RequestError) return json({ error: error.message }, error.status);
  log("error", "request.failed", { reason: reason(error) });
  return json({ error: "Something went wrong. Please try again later." }, 500);
}

/** Answers preflight requests and turns every error into a reply. */
export function serve(method: "GET" | "POST", handle: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    try {
      if (req.method !== method) throw new RequestError(`Use ${method}.`, 405);
      return await handle(req);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** Compares without telling an attacker how many characters were right. */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, i) => difference | (byte ^ b[i]), 0) === 0;
}
