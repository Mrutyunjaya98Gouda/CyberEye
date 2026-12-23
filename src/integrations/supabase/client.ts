import { createClient } from "@supabase/supabase-js";
import { config } from "@/lib/config";
import type { Database } from "./types";

export const supabase = createClient<Database>(config.url, config.key, {
  auth: { storage: localStorage, persistSession: true, autoRefreshToken: true },
});
