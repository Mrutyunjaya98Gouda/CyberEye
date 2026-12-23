import { createClient } from "npm:@supabase/supabase-js@2.121.0";

/** Reads a key in the newer format, a JSON object of names and keys, or in the older one. */
export function readKey(
  kind: "SECRET" | "PUBLISHABLE",
  env: (name: string) => string | undefined
): string {
  const keys = env(`SUPABASE_${kind}_KEYS`);
  if (keys) {
    try {
      const key = JSON.parse(keys).default;
      if (typeof key === "string" && key) return key;
    } catch {
      // Use the older format.
    }
  }
  const older = env(kind === "SECRET" ? "SUPABASE_SERVICE_ROLE_KEY" : "SUPABASE_ANON_KEY");
  if (!older) throw new Error(`The ${kind.toLowerCase()} key of the project is not set.`);
  return older;
}

function connect(kind: "SECRET" | "PUBLISHABLE") {
  const env = (name: string) => Deno.env.get(name);
  return createClient(env("SUPABASE_URL")!, readKey(kind, env), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Has every right. Use it only after requireUser(). */
export const serviceClient = () => connect("SECRET");
/** Has the rights of a visitor. */
export const publicClient = () => connect("PUBLISHABLE");
