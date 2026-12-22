// Request handling shared by the functions.
export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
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
  const text = await req.text();
  if (text.length > maxBytes) throw new RequestError("The request is too large.", 413);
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
  console.error("Unexpected error:", error instanceof Error ? error.message : error);
  return json({ error: "Something went wrong. Please try again later." }, 500);
}
