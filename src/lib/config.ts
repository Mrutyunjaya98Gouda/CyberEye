declare global {
  interface Window {
    CYBEREYE?: { supabaseUrl?: string; supabaseKey?: string };
  }
}

/** Set on the server in /config.js, so that one build works for every project. */
export const config = {
  url: window.CYBEREYE?.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || "",
  key: window.CYBEREYE?.supabaseKey || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "",
};

export const isConfigured = Boolean(config.url && config.key);
