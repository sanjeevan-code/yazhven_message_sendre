import { useEffect, useState } from "react";
import { Settings, Server, Upload, RefreshCw, Sparkles } from "lucide-react";
import { api, type HealthResponse } from "@/lib/api";
import { DataManagementSection } from "@/components/DataManagementSection";
import { SystemMonitoringSection } from "@/components/SystemMonitoringSection";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function SettingsPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [csvContent, setCsvContent] = useState("");
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<{
    provider: string;
    enabled: boolean;
    configured: boolean;
    model: string;
    lastSuccessAt: string | null;
    lastError: string | null;
    lastErrorAt: string | null;
    usage: {
      totalRequests: number;
      successfulRequests: number;
      failedRequests: number;
      totalTokens: number;
    };
    recentLogs: Array<{
      id: string;
      generationType: string;
      status: string;
      totalTokens: number | null;
      errorCode: string | null;
      createdAt: string;
    }>;
  } | null>(null);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    errorMessage?: string;
  } | null>(null);
  const [localStatus, setLocalStatus] = useState<{
    model: string;
    enabled: boolean;
    baseUrl?: string;
    lastSuccessAt: string | null;
    lastError: string | null;
    diagnostics: {
      runtimeReachable: boolean;
      installedModels: string[];
      selectedModelAvailable: boolean;
      cpuModel: string;
      cpuCores: number;
      totalMemoryMb: number;
      freeMemoryMb: number;
      maxConcurrent: number;
    };
  } | null>(null);

  async function handleTestAiConnection() {
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const res = await api.post("/ai/test-connection");
      setAiTestResult(res.data);
      await checkHealth();
    } catch (err) {
      setAiTestResult({
        ok: false,
        latencyMs: 0,
        errorMessage: err instanceof Error ? err.message : "Test connection failed"
      });
    } finally {
      setTestingAi(false);
    }
  }

  async function checkHealth() {
    setChecking(true);
    try {
      const [healthRes, aiRes, localRes] = await Promise.allSettled([
        api.get<HealthResponse>("/health"),
        api.get("/ai/status"),
        api.get("/ai/local-status")
      ]);
      setHealth(healthRes.status === "fulfilled" ? healthRes.value.data : null);
      setAiStatus(aiRes.status === "fulfilled" ? aiRes.value.data : null);
      setLocalStatus(localRes.status === "fulfilled" ? localRes.value.data : null);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    checkHealth();
  }, []);

  async function handleCsvImport(e: React.FormEvent) {
    e.preventDefault();
    if (!csvContent.trim()) return;
    setImportStatus("Importing...");
    try {
      const res = await api.post("/discovery/import-csv", { csvContent });
      setImportStatus(
        `Imported ${res.data.imported} new records (${res.data.duplicatesSkipped} duplicates skipped).`
      );
      setCsvContent("");
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : "CSV import failed");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500 mt-1">
          System health, public data source policies, and CSV connector import.
        </p>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Server className="h-4 w-4 text-sky-500" />
              Backend &amp; Infrastructure Health
            </CardTitle>
            <CardDescription>Live connectivity to Fastify API, PostgreSQL, and Redis</CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={checkHealth} disabled={checking}>
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {health ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-3 rounded-md border border-slate-200 bg-slate-50/50 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">API Server</span>
                <Badge variant={health.status === "ok" ? "success" : "warning"}>
                  {health.status.toUpperCase()}
                </Badge>
              </div>
              <div className="p-3 rounded-md border border-slate-200 bg-slate-50/50 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">PostgreSQL</span>
                <Badge
                  variant={health.dependencies.database === "connected" ? "success" : "danger"}
                >
                  {health.dependencies.database}
                </Badge>
              </div>
              <div className="p-3 rounded-md border border-slate-200 bg-slate-50/50 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">Redis / BullMQ</span>
                <Badge variant={health.dependencies.redis === "connected" ? "success" : "danger"}>
                  {health.dependencies.redis}
                </Badge>
              </div>
            </div>
          ) : (
            <div className="text-sm text-rose-600">
              Unable to reach API health endpoint. Ensure `@leadflow/api` is running on port 4000.
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-sky-500" />
            CSV Data Source Connector
          </CardTitle>
          <CardDescription>
            Paste CSV data with headers (name,category,phone,email,website,address,city,state,country)
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCsvImport} className="space-y-3">
            <textarea
              value={csvContent}
              onChange={(e) => setCsvContent(e.target.value)}
              rows={5}
              placeholder="name,category,phone,city,state,country&#10;Sri Sai Traders,hardware,+919876543210,Hosur,Tamil Nadu,India"
              className="w-full rounded-md border border-slate-200 p-3 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">{importStatus || ""}</span>
              <Button type="submit" disabled={!csvContent.trim()}>
                Import CSV Records
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-500" />
              LLM Provider Health Dashboard
            </CardTitle>
            <CardDescription>
              Multi-provider AI status, usage statistics, and live connection check (credentials remain server-side)
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={handleTestAiConnection} disabled={testingAi}>
            <RefreshCw className={`h-3.5 w-3.5 ${testingAi ? "animate-spin" : ""}`} />
            {testingAi ? "Testing..." : "Test Connection"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {aiStatus ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <div className="p-3 rounded-md border border-slate-200 bg-slate-50/50">
                  <div className="text-xs text-slate-500">Active Provider</div>
                  <div className="font-semibold text-slate-900 mt-0.5 uppercase">
                    {aiStatus.provider}
                  </div>
                </div>
                <div className="p-3 rounded-md border border-slate-200 bg-slate-50/50">
                  <div className="text-xs text-slate-500">Configured Model</div>
                  <div className="font-medium text-slate-900 mt-0.5 truncate">{aiStatus.model}</div>
                </div>
                <div className="p-3 rounded-md border border-slate-200 bg-slate-50/50 flex items-center justify-between">
                  <div>
                    <div className="text-xs text-slate-500">Connection Status</div>
                    <div className="font-medium text-slate-900 mt-0.5">
                      {!aiStatus.enabled
                        ? "Disabled"
                        : aiStatus.configured
                          ? "Configured"
                          : "Missing Credentials"}
                    </div>
                  </div>
                  <Badge variant={aiStatus.enabled && aiStatus.configured ? "success" : "warning"}>
                    {aiStatus.enabled && aiStatus.configured ? "Ready" : "Action Needed"}
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-2.5 rounded-md border border-slate-200">
                  <span className="text-slate-500">Total Requests:</span>{" "}
                  <strong className="text-slate-900">{aiStatus.usage?.totalRequests ?? 0}</strong>
                </div>
                <div className="p-2.5 rounded-md border border-slate-200">
                  <span className="text-slate-500">Succeeded:</span>{" "}
                  <strong className="text-emerald-700">
                    {aiStatus.usage?.successfulRequests ?? 0}
                  </strong>
                </div>
                <div className="p-2.5 rounded-md border border-slate-200">
                  <span className="text-slate-500">Failed:</span>{" "}
                  <strong className="text-rose-700">{aiStatus.usage?.failedRequests ?? 0}</strong>
                </div>
                <div className="p-2.5 rounded-md border border-slate-200">
                  <span className="text-slate-500">Total Tokens:</span>{" "}
                  <strong className="text-slate-900">{aiStatus.usage?.totalTokens ?? 0}</strong>
                </div>
              </div>

              <div className="text-xs text-slate-600 space-y-1">
                <div>
                  <strong>Last Successful Request:</strong>{" "}
                  {aiStatus.lastSuccessAt
                    ? new Date(aiStatus.lastSuccessAt).toLocaleString()
                    : "None yet"}
                </div>
                {aiStatus.lastError && (
                  <div className="text-rose-700">
                    <strong>Last Error:</strong> {aiStatus.lastError}
                  </div>
                )}
              </div>

              {aiTestResult && (
                <div
                  className={`p-3 rounded-md border text-xs ${
                    aiTestResult.ok
                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : "bg-rose-50 border-rose-200 text-rose-700"
                  }`}
                >
                  {aiTestResult.ok
                    ? `Connection verified in ${aiTestResult.latencyMs}ms.`
                    : `Connection failed: ${aiTestResult.errorMessage}`}
                </div>
              )}

              {localStatus && (
                <div className="p-3 rounded-md border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">Local LLM Runtime (Ollama / llama.cpp)</span>
                    <Badge variant={localStatus.diagnostics.runtimeReachable ? "success" : "secondary"}>
                      {localStatus.diagnostics.runtimeReachable ? "Runtime Online" : "Runtime Offline"}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
                    <div>
                      <strong>Model:</strong> {localStatus.model} (
                      {localStatus.diagnostics.selectedModelAvailable ? "Installed" : "Not detected"})
                    </div>
                    <div>
                      <strong>Concurrency Limit:</strong> {localStatus.diagnostics.maxConcurrent} req
                    </div>
                    <div>
                      <strong>CPU:</strong> {localStatus.diagnostics.cpuCores} cores ({localStatus.diagnostics.cpuModel})
                    </div>
                    <div>
                      <strong>Memory:</strong>{" "}
                      {(localStatus.diagnostics.freeMemoryMb / 1024).toFixed(1)} GB free /{" "}
                      {(localStatus.diagnostics.totalMemoryMb / 1024).toFixed(1)} GB total
                    </div>
                  </div>
                  {localStatus.diagnostics.installedModels.length > 0 && (
                    <div className="text-slate-600">
                      <strong>Detected Local Models:</strong>{" "}
                      {localStatus.diagnostics.installedModels.join(", ")}
                    </div>
                  )}
                </div>
              )}

              {aiStatus.recentLogs.length > 0 && (
                <div className="text-xs space-y-1 pt-2 border-t border-slate-100">
                  {aiStatus.recentLogs.slice(0, 5).map((log) => (
                    <div key={log.id} className="flex justify-between text-slate-600">
                      <span>{log.generationType}</span>
                      <span>
                        {log.status} {log.totalTokens ? `(${log.totalTokens} tok)` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-500">AI status unavailable.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-sky-500" />
            Public Data Usage Policy
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-slate-600 space-y-2">
          <p>
            • LeadFlow uses free, permitted public data sources (OpenStreetMap Nominatim &amp;
            Overpass API) and user-supplied CSV imports.
          </p>
          <p>
            • Nominatim requests are rate-limited to at most 1 request/second with a descriptive
            User-Agent, and repeated place searches are cached for 24 hours.
          </p>
          <p>
            • Public OSM coverage varies by region and does not claim to list every business in a
            city.
          </p>
        </CardContent>
      </Card>

      <SystemMonitoringSection />
      <DataManagementSection onDeleted={() => void checkHealth()} />
    </div>
  );
}
