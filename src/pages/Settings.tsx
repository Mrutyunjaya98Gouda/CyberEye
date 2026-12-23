import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Page } from "@/components/layout/Page";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { callFunction } from "@/lib/scans";

type Usage = Pick<
  Database["public"]["Tables"]["usage_events"]["Row"],
  "id" | "kind" | "domain" | "created_at"
>;

const KINDS: Record<string, string> = {
  scan: "Scan requested",
  ai: "AI suggestion",
  verify: "Domain check",
  delete: "Attempt to delete the account",
};

const Settings = () => {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState("90");
  const [usage, setUsage] = useState<Usage[]>([]);
  const [password, setPassword] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  // Set by the link in a "forgot password" mail.
  const [forgotten, setForgotten] = useState(window.location.hash === "#new-password");
  const userId = user?.id;

  useEffect(() => {
    if (!loading && !userId) navigate("/auth");
  }, [userId, loading, navigate]);

  useEffect(() => {
    if (!userId) return;
    void (async () => {
      const [settings, events] = await Promise.all([
        supabase.from("user_settings").select("retention_days").maybeSingle(),
        supabase
          .from("usage_events")
          .select("id, kind, domain, created_at")
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      if (settings.error || events.error) {
        toast.error("Could not load your settings. Please try again later.");
        return;
      }
      if (settings.data) setDays(String(settings.data.retention_days));
      setUsage(events.data);
    })();
  }, [userId]);

  if (loading || !user) return null;

  const saveRetention = async (event: React.FormEvent) => {
    event.preventDefault();
    const { error } = await supabase
      .from("user_settings")
      .upsert({ user_id: user.id, retention_days: Number(days) });
    if (error) toast.error("Use a number of days from 1 to 365.");
    else toast.success("Saved");
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const { error } = await supabase.auth.updateUser({
      password: next,
      ...(forgotten ? {} : { current_password: current }),
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    // Whoever else is signed in with this account must not stay signed in.
    await supabase.auth.signOut({ scope: "others" });
    setCurrent("");
    setNext("");
    setForgotten(false);
    toast.success("Your password was changed, and other devices were signed out");
  };

  const deleteAllScans = async () => {
    setBusy(true);
    const { error } = await supabase.from("scans").delete().eq("user_id", user.id);
    setBusy(false);
    if (error) toast.error(`Could not delete your scans: ${error.message}`);
    else toast.success("All your scans were deleted");
  };

  const deleteAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await callFunction("account", { action: "delete", password });
      await signOut();
      toast.success("Your account was deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The account was not deleted.");
    } finally {
      setBusy(false);
      setPassword("");
    }
  };

  return (
    <Page title="Settings">
      <Card className="p-6 bg-card/30 space-y-4">
        <h2 className="font-mono font-semibold">Account</h2>
        <p className="text-sm text-muted-foreground">
          Signed in as <span className="text-foreground">{user.email}</span>
        </p>
        <Button variant="outline" onClick={signOut}>
          <LogOut />
          Sign out
        </Button>
        <form onSubmit={changePassword} className="flex flex-wrap items-end gap-3 pt-2">
          {!forgotten && (
            <div className="space-y-2">
              <Label htmlFor="current-password">Current password</Label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                required
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              value={next}
              onChange={(event) => setNext(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" disabled={busy}>
            Change password
          </Button>
        </form>
      </Card>

      <Card className="p-6 bg-card/30 space-y-4">
        <h2 className="font-mono font-semibold">Your scans</h2>
        <form onSubmit={saveRetention} className="flex items-end gap-3">
          <div className="space-y-2">
            <Label htmlFor="days">Delete scans after this many days</Label>
            <Input
              id="days"
              type="number"
              min={1}
              max={365}
              required
              className="w-28"
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline">
            Save
          </Button>
        </form>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={busy}>
              <Trash2 />
              Delete all scans now
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete all your scans?</AlertDialogTitle>
              <AlertDialogDescription>
                This removes every scan and its results. It cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={deleteAllScans}>Delete all scans</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Card>

      <Card className="p-6 bg-card/30 space-y-4">
        <h2 className="font-mono font-semibold">Usage</h2>
        <p className="text-sm text-muted-foreground">
          You can request 10 scans an hour. These records are kept for 90 days.
        </p>
        {usage.length === 0 ? (
          <p className="text-sm">Nothing yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 font-medium">Time</th>
                <th className="py-1 font-medium">Action</th>
                <th className="py-1 font-medium">Domain</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((event) => (
                <tr key={event.id}>
                  <td className="py-1 pr-3">{new Date(event.created_at).toLocaleString()}</td>
                  <td className="py-1 pr-3">{KINDS[event.kind] ?? event.kind}</td>
                  <td className="py-1 font-mono break-all">{event.domain ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card className="p-6 bg-card/30 border-destructive/50 space-y-4">
        <h2 className="font-mono font-semibold">Delete account</h2>
        <p className="text-sm text-muted-foreground">
          This removes your account, domains, scans and results at once. It cannot be undone. The
          names of the domains that you scanned stay for up to 90 days without your account, so that
          the limit for each domain keeps working.
        </p>
        <form onSubmit={deleteAccount} className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="space-y-2 flex-1">
            <Label htmlFor="password">Your password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" variant="destructive" disabled={busy || !password}>
            <Trash2 />
            Delete account
          </Button>
        </form>
      </Card>
    </Page>
  );
};

export default Settings;
