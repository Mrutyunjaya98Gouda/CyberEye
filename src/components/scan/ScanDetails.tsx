import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { fetchSubdomains, type ScanRow } from "@/lib/scans";
import { Loader2, Globe, Activity, AlertTriangle, Cloud } from "lucide-react";
import { Subdomain } from "@/types/subdomain";

interface ScanDetailsProps {
  scan: ScanRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ScanDetails = ({ scan, open, onOpenChange }: ScanDetailsProps) => {
  const [subdomains, setSubdomains] = useState<Subdomain[]>([]);
  const [loading, setLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!scan || !open) return;
    let current = true;
    setLoading(true);
    setError(null);
    setSubdomains([]);
    fetchSubdomains(scan.id)
      .then((rows) => current && setSubdomains(rows))
      .catch((e: Error) => current && setError(e.message))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [scan, open]);

  const getRiskColor = (score: number) => {
    if (score >= 80) return "text-destructive";
    if (score >= 50) return "text-warning";
    return "text-success";
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] flex flex-col p-0 gap-0">
        <DialogHeader className="p-6 pb-4 border-b">
          <DialogTitle className="flex items-center gap-2 text-xl font-mono">
            <Globe className="h-5 w-5 text-brand" />
            Scan Details: {scan?.target_domain}
          </DialogTitle>
          <div className="flex gap-4 mt-4 text-sm text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <Globe className="h-4 w-4" />
              <span>{scan?.total_subdomains} Total</span>
            </div>
            <div className="flex items-center gap-1.5 text-success">
              <Activity className="h-4 w-4" />
              <span>{scan?.active_subdomains} Active</span>
            </div>
            <div className="flex items-center gap-1.5 text-destructive">
              <AlertTriangle className="h-4 w-4" />
              <span>{scan?.anomalies} Anomalies</span>
            </div>
            <div className="flex items-center gap-1.5 text-info">
              <Cloud className="h-4 w-4" />
              <span>{scan?.cloud_assets} Cloud</span>
            </div>
          </div>
        </DialogHeader>

        {(error || scan?.error_message) && (
          <p role="alert" className="px-6 pt-4 text-sm text-warning">
            {error ? `Could not load the results: ${error}` : scan?.error_message}
          </p>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-8 w-8 animate-spin text-brand" />
          </div>
        ) : (
          <ScrollArea aria-label="Details of the scan" className="flex-1 p-6">
            <div className="space-y-6">
              {/* Subdomains Table */}
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Subdomain</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>IP Address</TableHead>
                      <TableHead>Tech</TableHead>
                      <TableHead className="text-right">Risk Score</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {subdomains.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                          No subdomains found for this scan.
                        </TableCell>
                      </TableRow>
                    ) : (
                      subdomains.map((sub) => (
                        <TableRow key={sub.id}>
                          <TableCell className="font-mono font-medium">
                            <div className="flex flex-col">
                              <span>{sub.name}</span>
                              {sub.takeoverVulnerable && (
                                <Badge
                                  variant="destructive"
                                  className="w-fit mt-1 text-[10px] px-1 py-0 h-4"
                                >
                                  Takeover
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={sub.status === "active" ? "success" : "secondary"}>
                              {sub.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {sub.ipAddresses?.[0] || "N/A"}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {sub.technologies?.slice(0, 2).map((tech, i) => (
                                <Badge key={i} variant="outline" className="text-[10px] h-5 px-1">
                                  {tech}
                                </Badge>
                              ))}
                              {(sub.technologies?.length || 0) > 2 && (
                                <span className="text-[10px] text-muted-foreground">
                                  +{sub.technologies.length - 2}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className={`font-mono font-bold ${getRiskColor(sub.riskScore)}`}>
                              {sub.riskScore}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
};
