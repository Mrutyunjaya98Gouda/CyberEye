import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Page } from "@/components/layout/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { callFunction, fetchDomains, type DomainRow } from "@/lib/scans";

const text = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");

function CopyValue({ label, value }: { label: string; value: string }) {
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => toast.success(`${label} copied`),
      () => toast.error("Copying is not allowed here. Select the text instead.")
    );
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-2">
        <code className="font-mono text-sm break-all">{value}</code>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={copy}
        >
          <Copy />
        </Button>
      </dd>
    </div>
  );
}

const Domains = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [domains, setDomains] = useState<DomainRow[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) navigate("/auth");
  }, [user, loading, navigate]);

  const load = useCallback(async () => {
    try {
      setDomains(await fetchDomains());
    } catch (error) {
      toast.error(`Could not load your domains: ${text(error)}`);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const act = async (key: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try {
      await action();
      if (done) toast.success(done);
    } catch (error) {
      toast.error(text(error));
    }
    await load();
    setBusy(null);
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    void act("add", async () => {
      await callFunction("domains", { action: "add", name });
      setName("");
    });
  };

  const remove = async (domain: DomainRow) => {
    const { error } = await supabase.from("domains").delete().eq("id", domain.id);
    if (error) throw new Error(error.message);
  };

  if (loading || !user) return null;

  return (
    <Page title="Domains">
      <p className="text-sm text-muted-foreground">
        CyberEye scans only domains that you control. You prove it with a DNS record, and CyberEye
        reads that record again before every scan. Remove it to stop all scans of the domain.
      </p>

      <Card className="p-6 bg-card/30">
        <form onSubmit={add} className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1 space-y-2">
            <Label htmlFor="domain">Add a domain</Label>
            <Input
              id="domain"
              placeholder="example.com"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim() || busy !== null}>
            Add domain
          </Button>
        </form>
      </Card>

      {domains === null ? (
        <Loader2 className="h-6 w-6 animate-spin" role="status" aria-label="Loading" />
      ) : domains.length === 0 ? (
        <p className="text-sm text-muted-foreground">You have not added a domain yet.</p>
      ) : (
        <ul className="space-y-4">
          {domains.map((domain) => (
            <li key={domain.id}>
              <Card className="p-6 bg-card/30 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-mono text-lg break-all">{domain.name}</h2>
                  <Badge variant={domain.verified_at ? "success" : "warning"}>
                    {domain.verified_at ? "Verified" : "Not verified"}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto"
                    aria-label={`Remove ${domain.name}`}
                    disabled={busy !== null}
                    onClick={() => act(domain.id, () => remove(domain), "Domain removed")}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {domain.verified_at ? (
                  <p className="text-sm text-muted-foreground">
                    Last checked {new Date(domain.last_checked_at!).toLocaleString()}. Keep the TXT
                    record at{" "}
                    <code className="font-mono break-all">_cybereye-challenge.{domain.name}</code>.
                  </p>
                ) : (
                  <>
                    <p className="text-sm">Add this TXT record where you manage the DNS:</p>
                    <dl className="space-y-3">
                      <CopyValue label="Name" value={`_cybereye-challenge.${domain.name}`} />
                      <CopyValue label="Value" value={`token=${domain.token}`} />
                    </dl>
                  </>
                )}
                <Button
                  variant={domain.verified_at ? "outline" : "default"}
                  disabled={busy !== null}
                  onClick={() =>
                    act(
                      domain.id,
                      () => callFunction("domains", { action: "verify", id: domain.id }),
                      `${domain.name} is verified`
                    )
                  }
                >
                  {busy === domain.id && <Loader2 className="animate-spin" />}
                  {domain.verified_at ? "Check again" : "Verify"}
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
};

export default Domains;
