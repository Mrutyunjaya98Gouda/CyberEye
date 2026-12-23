import { useEffect, useState } from "react";
import { Page } from "@/components/layout/Page";
import { Card } from "@/components/ui/card";
import { config } from "@/lib/config";

interface Health {
  status: "ok" | "degraded" | "down";
  version?: string;
  problems: string[];
  waiting?: number;
  running?: number;
}

const TEXT = {
  ok: "Everything works",
  degraded: "Working with problems",
  down: "Not working",
};
const PROBLEMS: Record<string, string> = {
  server: "The server cannot be reached.",
  database: "The database does not answer.",
  queue: "Scans have been waiting for more than 10 minutes.",
  maintenance: "The clean-up of old data is not running.",
};

const Status = () => {
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    fetch(`${config.url}/functions/v1/health`, { signal: AbortSignal.timeout(10_000) })
      .then((response) => response.json())
      .then((data: Health) => {
        if (!(data.status in TEXT)) throw new Error("Unknown reply");
        setHealth(data);
      })
      .catch(() => setHealth({ status: "down", problems: ["server"] }));
  }, []);

  return (
    <Page title="Status">
      <Card className="p-6 bg-card/30 space-y-3" role="status">
        {health ? (
          <>
            <h2
              className={`text-lg font-semibold ${health.status === "ok" ? "text-success" : health.status === "down" ? "text-destructive" : "text-warning"}`}
            >
              {TEXT[health.status]}
            </h2>
            {health.problems.map((problem) => (
              <p key={problem}>{PROBLEMS[problem] ?? problem}</p>
            ))}
            {health.waiting !== undefined && (
              <p className="text-sm text-muted-foreground">
                Scans waiting: {health.waiting}. Scans running: {health.running}. Server version{" "}
                {health.version}.
              </p>
            )}
          </>
        ) : (
          <p>Checking…</p>
        )}
      </Card>
    </Page>
  );
};

export default Status;
