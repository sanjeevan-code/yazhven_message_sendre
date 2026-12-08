import { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface SystemHealthResponse {
  overallStatus: "healthy" | "warning" | "critical";
  dependencies: { api: string; database: string; redis: string };
  queues: Array<{ name: string; waiting: number; active: number; failed: number; delayed: number }>;
  failures: {
    failedDiscoveryJobs: number;
    failedCampaignLeads: number;
    totalFailedQueueJobs: number;
  };
  whatsappAccounts: Array<{ status: string; count: number }>;
  lastBackup: { filename: string; sizeBytes: number; createdAt: string } | null;
}

export function SystemMonitoringSection() {
  const [data, setData] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(false);

  async function loadSystemHealth() {
    setLoading(true);
    try {
      const res = await api.get<SystemHealthResponse>("/health/system");
      setData(res.data);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSystemHealth();
  }, []);

  if (!data) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-sky-500" />
            System Health &amp; Worker Monitoring
            <Badge
              variant={
                data.overallStatus === "healthy"
                  ? "success"
                  : data.overallStatus === "warning"
                    ? "default"
                    : "danger"
              }
            >
              {data.overallStatus.toUpperCase()}
            </Badge>
          </CardTitle>
          <CardDescription>
            Admin-only live status for PostgreSQL, Redis, BullMQ queues, and backups.
          </CardDescription>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void loadSystemHealth()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-slate-500">Database / Redis</div>
            <div className="font-semibold text-slate-900">
              {data.dependencies.database} / {data.dependencies.redis}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-slate-500">Failed Discovery / Campaign</div>
            <div className="font-semibold text-rose-700">
              {data.failures.failedDiscoveryJobs} / {data.failures.failedCampaignLeads}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-slate-500">WhatsApp Accounts</div>
            <div className="font-semibold text-slate-900">
              {data.whatsappAccounts.map((w) => `${w.status}: ${w.count}`).join(", ") || "None"}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-slate-500">Last Backup</div>
            <div className="font-semibold text-slate-900 truncate">
              {data.lastBackup ? data.lastBackup.filename : "None recorded"}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500 uppercase">
                <th className="p-2">Queue</th>
                <th className="p-2">Waiting</th>
                <th className="p-2">Active</th>
                <th className="p-2">Delayed</th>
                <th className="p-2">Failed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.queues.map((q) => (
                <tr key={q.name}>
                  <td className="p-2 font-medium text-slate-900">{q.name}</td>
                  <td className="p-2">{q.waiting}</td>
                  <td className="p-2">{q.active}</td>
                  <td className="p-2">{q.delayed}</td>
                  <td className="p-2 text-rose-700 font-medium">{q.failed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
