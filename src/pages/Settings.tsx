import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Database, LogOut, Settings as SettingsIcon, Trash2, User } from "lucide-react";
import { toast } from "sonner";
import { Header } from "@/components/layout/Header";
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
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

const Settings = () => {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!loading && !user) navigate("/auth");
  }, [user, loading, navigate]);

  if (loading || !user) return null;

  const deleteAllScans = async () => {
    setDeleting(true);
    const { error } = await supabase.from("scans").delete().eq("user_id", user.id);
    setDeleting(false);
    if (error) toast.error(`Could not delete your scans: ${error.message}`);
    else toast.success("All your scans were deleted");
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-6 py-8 space-y-6 max-w-3xl">
        <h1 className="text-2xl font-bold font-mono text-foreground flex items-center gap-3">
          <SettingsIcon className="h-6 w-6 text-primary" />
          Settings
        </h1>

        <Card className="p-6 bg-card/30 border-border/50 space-y-4">
          <h2 className="font-mono font-semibold flex items-center gap-2">
            <User className="h-5 w-5 text-primary" />
            Account
          </h2>
          <p className="text-sm text-muted-foreground">
            Signed in as <span className="text-foreground">{user.email}</span>
          </p>
          <Button variant="outline" onClick={signOut}>
            <LogOut className="h-4 w-4 mr-2" />
            Sign out
          </Button>
        </Card>

        <Card className="p-6 bg-card/30 border-border/50 space-y-4">
          <h2 className="font-mono font-semibold flex items-center gap-2">
            <Database className="h-5 w-5 text-primary" />
            Your data
          </h2>
          <p className="text-sm text-muted-foreground">
            Scans stay in your account until you delete them.
          </p>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={deleting}>
                <Trash2 className="h-4 w-4 mr-2" />
                Delete all scans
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
      </main>
    </div>
  );
};

export default Settings;
