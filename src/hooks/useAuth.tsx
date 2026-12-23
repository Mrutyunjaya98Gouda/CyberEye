import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { AuthError, Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  /** needsConfirmation is true when the user must open a link in an email first. */
  signUp: (
    email: string,
    password: string
  ) => Promise<{ error: Error | null; needsConfirmation: boolean }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Earlier versions kept pretend accounts in the browser, including passwords in
 * plain text, and stored generated scan results beside them. Remove what is left.
 */
export function removeLegacyData() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("cybereye_mock_") || key.startsWith("cybereye_local_")) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage is unavailable, so there is nothing to remove.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    removeLegacyData();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, next) => {
      // The link in a "forgot password" mail signs in and must lead to the form for a new one.
      if (event === "PASSWORD_RECOVERY") window.location.replace("/settings#new-password");
      setSession(next);
      setLoading(false);
    });
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .catch(() => setSession(null))
      .finally(() => setLoading(false));
    return () => subscription.unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      return { error };
    } catch {
      return { error: new AuthError("The server could not be reached. Please try again later.") };
    }
  };

  const signUp = async (email: string, password: string) => {
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin + "/" },
      });
      return { error, needsConfirmation: !error && !data.session };
    } catch {
      return {
        error: new AuthError("The server could not be reached. Please try again later."),
        needsConfirmation: false,
      };
    }
  };

  const signOut = async () => {
    // Ends the session in this browser even if the server cannot be reached.
    await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    setSession(null);
  };

  return (
    <AuthContext.Provider
      value={{ user: session?.user ?? null, session, loading, signIn, signUp, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
