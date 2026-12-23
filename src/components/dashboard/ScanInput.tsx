import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Zap, Settings2 } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { fetchDomains } from "@/lib/scans";
import { ScanOptions } from "@/types/subdomain";

interface ScanInputProps {
  onScan: (domain: string, options?: ScanOptions) => void;
  isScanning: boolean;
}

export function ScanInput({ onScan, isScanning }: ScanInputProps) {
  const { user } = useAuth();
  const userId = user?.id;
  const [domain, setDomain] = useState("");
  const [verified, setVerified] = useState<string[] | null>(null);

  useEffect(() => {
    if (!userId) return;
    fetchDomains()
      .then((rows) => {
        const names = rows.filter((row) => row.verified_at).map((row) => row.name);
        setVerified(names);
        setDomain((current) => current || (names[0] ?? ""));
      })
      .catch(() => setVerified(null));
  }, [userId]);

  const [options, setOptions] = useState<ScanOptions>({
    ctLogs: true,
    dnsBruteforce: true,
    httpProbe: true,
    techFingerprint: true,
    takeoverCheck: true,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (domain) {
      onScan(domain, options);
    }
  };

  const updateOption = (key: keyof ScanOptions, value: boolean) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <Card className="p-6 border-primary/20 bg-card/50 backdrop-blur-xs">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center gap-2 mb-4">
          <div className="h-2 w-2 rounded-full bg-primary animate-pulse" />
          <h2 className="text-sm font-mono text-brand">New scan</h2>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap gap-3">
          <Select
            value={domain}
            onValueChange={setDomain}
            disabled={isScanning || !verified?.length}
          >
            <SelectTrigger
              className="h-12 text-lg bg-background/50 flex-1"
              aria-label="Domain to scan"
            >
              <SelectValue placeholder="No verified domain" />
            </SelectTrigger>
            <SelectContent>
              {verified?.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-12 w-12 shrink-0"
                aria-label="Scan options"
                disabled={isScanning}
              >
                <Settings2 className="h-5 w-5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80" align="end">
              <div className="space-y-4">
                <div className="space-y-1">
                  <h3 className="font-mono font-semibold text-sm">Scan options</h3>
                  <p className="text-xs text-muted-foreground">
                    Configure what the scan should include
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="ctLogs" className="flex flex-col gap-0.5">
                      <span>Certificate Transparency</span>
                      <span className="text-xs text-muted-foreground font-normal">
                        Query CT logs for subdomains
                      </span>
                    </Label>
                    <Switch
                      id="ctLogs"
                      checked={options.ctLogs}
                      onCheckedChange={(checked) => updateOption("ctLogs", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <Label htmlFor="dnsBruteforce" className="flex flex-col gap-0.5">
                      <span>DNS Brute Force</span>
                      <span className="text-xs text-muted-foreground font-normal">
                        Test common subdomain wordlist
                      </span>
                    </Label>
                    <Switch
                      id="dnsBruteforce"
                      checked={options.dnsBruteforce}
                      onCheckedChange={(checked) => updateOption("dnsBruteforce", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <Label htmlFor="httpProbe" className="flex flex-col gap-0.5">
                      <span>HTTP Probe</span>
                      <span className="text-xs text-muted-foreground font-normal">
                        Check if subdomains respond
                      </span>
                    </Label>
                    <Switch
                      id="httpProbe"
                      checked={options.httpProbe}
                      onCheckedChange={(checked) => updateOption("httpProbe", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <Label htmlFor="techFingerprint" className="flex flex-col gap-0.5">
                      <span>Tech Fingerprinting</span>
                      <span className="text-xs text-muted-foreground font-normal">
                        Detect technologies used
                      </span>
                    </Label>
                    <Switch
                      id="techFingerprint"
                      checked={options.techFingerprint}
                      onCheckedChange={(checked) => updateOption("techFingerprint", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <Label htmlFor="takeoverCheck" className="flex flex-col gap-0.5">
                      <span>Takeover Check</span>
                      <span className="text-xs text-muted-foreground font-normal">
                        Check for vulnerable CNAMEs
                      </span>
                    </Label>
                    <Switch
                      id="takeoverCheck"
                      checked={options.takeoverCheck}
                      onCheckedChange={(checked) => updateOption("takeoverCheck", checked)}
                    />
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <Button
            type="submit"
            variant="cyber"
            className="h-12 px-6 min-w-[140px]"
            disabled={!domain || isScanning}
          >
            {isScanning ? (
              <>
                <div className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                <span>Scanning...</span>
              </>
            ) : (
              <>
                <Zap className="h-4 w-4" />
                <span>Start Scan</span>
              </>
            )}
          </Button>
        </div>

        {userId && (
          <p className="text-sm text-muted-foreground">
            {verified?.length === 0 && "Before the first scan, prove that you control a domain. "}
            <Link to="/domains" className="text-brand underline underline-offset-4">
              Manage domains
            </Link>
          </p>
        )}
      </form>
    </Card>
  );
}
