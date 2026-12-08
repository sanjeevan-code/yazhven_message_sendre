import { useEffect, useState } from "react";
import { Trash2, AlertTriangle, Database, RefreshCw, Download } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface DataPreviewCounts {
  businesses: number;
  businessCategories: number;
  discoverySearches: number;
  rawDiscoveryRecords: number;
  campaigns: number;
  campaignMessages: number;
  messageTemplates: number;
  mediaAssets: number;
  whatsAppAccounts: number;
  crmActivities: number;
  consentRecords: number;
  otherRelatedRecords: number;
}

interface AdminActivityItem {
  id: string;
  action: string;
  entity: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

interface DataPreviewResponse {
  counts: DataPreviewCounts;
  totalRecords: number;
  recentAdminActivity?: AdminActivityItem[];
}

interface DeletionResult {
  deleted: boolean;
  totalDeleted: number;
  backup: {
    backupId: string;
    filename: string;
    sizeBytes: number;
    createdAt: string;
  } | null;
  queuesCleared: string[];
}

export function DataManagementSection({ onDeleted }: { onDeleted?: () => void }) {
  const [preview, setPreview] = useState<DataPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [confirmationText, setConfirmationText] = useState("");
  const [createBackup, setCreateBackup] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeletionResult | null>(null);

  // P3.1: Export state
  const [exportCategory, setExportCategory] = useState("");
  const [exportWebsiteStatus, setExportWebsiteStatus] = useState<"all" | "has_website" | "no_website">("all");
  const [exportMinScore, setExportMinScore] = useState(0);
  const [exporting, setExporting] = useState<"csv" | "json" | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  // P3.2: Selective deletion state
  const [selectiveTarget, setSelectiveTarget] = useState<"by_category" | "old_discovery" | "by_filters">("by_category");
  const [selectiveCategory, setSelectiveCategory] = useState("");
  const [selectiveDays, setSelectiveDays] = useState(30);
  const [selectivePreviewCount, setSelectivePreviewCount] = useState<number | null>(null);
  const [selectiveConfirmed, setSelectiveConfirmed] = useState(false);
  const [selectiveWorking, setSelectiveWorking] = useState(false);

  async function handleExport(format: "csv" | "json") {
    setExporting(format);
    setExportMessage(null);
    setError(null);
    try {
      const res = await api.get("/admin/export", {
        params: {
          format,
          category: exportCategory,
          websiteStatus: exportWebsiteStatus,
          minLeadScore: exportMinScore
        },
        responseType: "blob"
      });
      const blob = new Blob([res.data], {
        type: format === "csv" ? "text/csv;charset=utf-8" : "application/json"
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leadflow-businesses.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setExportMessage(`Exported businesses as ${format.toUpperCase()} successfully.`);
      await loadPreview();
    } catch {
      setError(`Failed to export ${format.toUpperCase()}. Ensure you are signed in.`);
    } finally {
      setExporting(null);
    }
  }

  async function handleSelectivePreview() {
    setSelectiveWorking(true);
    setError(null);
    try {
      const res = await api.post("/admin/selective-delete/preview", {
        target: selectiveTarget,
        category: selectiveCategory.trim() || undefined,
        olderThanDays: selectiveDays
      });
      setSelectivePreviewCount(res.data.affectedCount ?? 0);
      setSelectiveConfirmed(false);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to preview selective deletion.";
      setError(msg);
    } finally {
      setSelectiveWorking(false);
    }
  }

  async function handleSelectiveDelete() {
    if (!selectiveConfirmed) return;
    setSelectiveWorking(true);
    setError(null);
    try {
      const res = await api.post("/admin/selective-delete", {
        target: selectiveTarget,
        category: selectiveCategory.trim() || undefined,
        olderThanDays: selectiveDays,
        confirmed: true
      });
      setExportMessage(
        `Selectively deleted ${res.data.deletedCount} record(s) (${res.data.target}).`
      );
      setSelectivePreviewCount(null);
      setSelectiveConfirmed(false);
      await loadPreview();
      onDeleted?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Selective deletion failed.";
      setError(msg);
    } finally {
      setSelectiveWorking(false);
    }
  }

  async function loadPreview() {
    setLoadingPreview(true);
    try {
      const res = await api.get<DataPreviewResponse>("/admin/data-preview");
      setPreview(res.data);
    } catch {
      setPreview(null);
    } finally {
      setLoadingPreview(false);
    }
  }

  useEffect(() => {
    void loadPreview();
  }, []);

  async function handleConfirmDelete() {
    if (confirmationText.trim() !== "DELETE ALL DATA") return;
    setDeleting(true);
    setError(null);
    try {
      const res = await api.post<DeletionResult>("/admin/delete-all-data", {
        confirmationText: confirmationText.trim(),
        createBackup
      });
      setResult(res.data);
      setShowModal(false);
      setConfirmationText("");
      try {
        localStorage.removeItem("leadflow_wa_common_settings");
      } catch {
        // Ignore storage errors
      }
      await loadPreview();
      onDeleted?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to delete database data.";
      setError(msg);
    } finally {
      setDeleting(false);
    }
  }

  const rows: Array<{ label: string; value: number }> = preview
    ? [
        { label: "Businesses", value: preview.counts.businesses },
        { label: "Business Categories", value: preview.counts.businessCategories },
        { label: "Discovery / Search History", value: preview.counts.discoverySearches },
        { label: "Raw Discovery Records", value: preview.counts.rawDiscoveryRecords },
        { label: "Campaigns", value: preview.counts.campaigns },
        { label: "Campaign Messages", value: preview.counts.campaignMessages },
        { label: "Message Templates", value: preview.counts.messageTemplates },
        { label: "Media Library Records", value: preview.counts.mediaAssets },
        { label: "WhatsApp Accounts & Sessions", value: preview.counts.whatsAppAccounts },
        { label: "CRM Activities", value: preview.counts.crmActivities },
        { label: "Consent & Suppression Records", value: preview.counts.consentRecords },
        { label: "Other Related Records", value: preview.counts.otherRelatedRecords }
      ]
    : [];

  return (
    <Card className="border-rose-200">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-rose-700">
            <Database className="h-4 w-4" />
            Data Management
          </CardTitle>
          <CardDescription>
            Permanently delete selected application data from the database. This action cannot be
            undone.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loadingPreview}
          onClick={() => void loadPreview()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? "animate-spin" : ""}`} />
          Refresh Counts
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {preview && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs">
            {rows.map((item) => (
              <div
                key={item.label}
                className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2"
              >
                <div className="text-slate-500">{item.label}</div>
                <div className="text-sm font-semibold text-slate-900">{item.value}</div>
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {result && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900 space-y-1">
            <div className="font-semibold">
              Successfully deleted {result.totalDeleted} record(s) across application tables.
            </div>
            {result.backup && (
              <div>
                Backup created: <span className="font-mono">{result.backup.filename}</span> (
                {result.backup.sizeBytes} bytes)
              </div>
            )}
            {result.queuesCleared.length > 0 && (
              <div>Cleared BullMQ queues: {result.queuesCleared.join(", ")}</div>
            )}
          </div>
        )}

        <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3 space-y-3">
          <div className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
            Export Business Data
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Input
              value={exportCategory}
              onChange={(e) => setExportCategory(e.target.value)}
              placeholder="Filter category (optional)"
              className="h-8 w-44 text-xs"
            />
            <select
              value={exportWebsiteStatus}
              onChange={(e) =>
                setExportWebsiteStatus(e.target.value as "all" | "has_website" | "no_website")
              }
              className="h-8 rounded border border-slate-200 bg-white px-2"
            >
              <option value="all">All Website Statuses</option>
              <option value="no_website">No Website</option>
              <option value="has_website">Has Website</option>
            </select>
            <Input
              type="number"
              min={0}
              max={100}
              value={exportMinScore}
              onChange={(e) =>
                setExportMinScore(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
              }
              placeholder="Min Score"
              className="h-8 w-24 text-xs"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exporting !== null}
              onClick={() => void handleExport("csv")}
            >
              <Download className="h-3.5 w-3.5" />
              {exporting === "csv" ? "Exporting..." : "Export CSV"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exporting !== null}
              onClick={() => void handleExport("json")}
            >
              <Download className="h-3.5 w-3.5" />
              {exporting === "json" ? "Exporting..." : "Export JSON"}
            </Button>
          </div>
          {exportMessage && <div className="text-xs text-sky-700 font-medium">{exportMessage}</div>}
        </div>

        <div className="rounded-md border border-amber-200 bg-amber-50/40 p-3 space-y-3">
          <div className="text-xs font-semibold text-amber-900 uppercase tracking-wide">
            Selective Data Deletion
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={selectiveTarget}
              onChange={(e) => {
                setSelectiveTarget(
                  e.target.value as "by_category" | "old_discovery" | "by_filters"
                );
                setSelectivePreviewCount(null);
              }}
              className="h-8 rounded border border-slate-200 bg-white px-2"
            >
              <option value="by_category">Businesses by Category</option>
              <option value="old_discovery">Old Discovery Records</option>
              <option value="by_filters">Businesses by Category Filter</option>
            </select>
            {selectiveTarget === "old_discovery" ? (
              <Input
                type="number"
                min={1}
                value={selectiveDays}
                onChange={(e) => setSelectiveDays(Math.max(1, Number(e.target.value) || 30))}
                placeholder="Older than days"
                className="h-8 w-32 text-xs"
              />
            ) : (
              <Input
                value={selectiveCategory}
                onChange={(e) => setSelectiveCategory(e.target.value)}
                placeholder="Exact category name..."
                className="h-8 w-48 text-xs"
              />
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={selectiveWorking}
              onClick={handleSelectivePreview}
            >
              Preview Affected
            </Button>
          </div>
          {selectivePreviewCount !== null && (
            <div className="space-y-2 text-xs">
              <div className="font-medium text-amber-900">
                {selectivePreviewCount} record(s) will be permanently deleted.
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={selectiveConfirmed}
                  onChange={(e) => setSelectiveConfirmed(e.target.checked)}
                />
                Confirm permanent deletion of {selectivePreviewCount} selected record(s)
              </label>
              <Button
                type="button"
                size="sm"
                className="bg-amber-600 text-white hover:bg-amber-700"
                disabled={selectiveWorking || !selectiveConfirmed || selectivePreviewCount === 0}
                onClick={handleSelectiveDelete}
              >
                Delete Selected Records
              </Button>
            </div>
          )}
        </div>

        {(preview?.recentAdminActivity ?? []).length > 0 && (
          <div className="space-y-1.5 text-xs">
            <div className="font-semibold text-slate-700">Recent Administrative Activity</div>
            <div className="max-h-32 overflow-y-auto divide-y divide-slate-200 rounded border border-slate-200 bg-white">
              {(preview?.recentAdminActivity ?? []).map((act) => (
                <div key={act.id} className="px-2.5 py-1.5 flex justify-between gap-2">
                  <span className="font-medium text-slate-800">{act.action}</span>
                  <span className="text-slate-500">
                    {new Date(act.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
          <div className="text-xs text-slate-600">
            Total records eligible for cleanup:{" "}
            <span className="font-semibold text-slate-900">{preview?.totalRecords ?? 0}</span>
          </div>
          <Button
            type="button"
            className="bg-rose-600 text-white hover:bg-rose-700"
            onClick={() => {
              setError(null);
              setConfirmationText("");
              setShowModal(true);
            }}
          >
            <Trash2 className="h-4 w-4" />
            Delete All Data
          </Button>
        </div>
      </CardContent>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-lg border border-rose-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start gap-2 text-rose-700">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-semibold">Confirm Permanent Data Deletion</h2>
                <p className="text-xs text-slate-600 mt-1">
                  You are about to permanently delete{" "}
                  <span className="font-semibold text-rose-700">
                    {preview?.totalRecords ?? 0}
                  </span>{" "}
                  application record(s). Database schema, migrations, environment settings, and user
                  accounts are preserved.
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={createBackup}
                onChange={(e) => setCreateBackup(e.target.checked)}
                className="rounded border-slate-300"
              />
              Create PostgreSQL snapshot backup before deletion (recommended)
            </label>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-all-confirm-input"
                className="text-xs font-medium text-slate-700"
              >
                Type <span className="font-mono font-semibold">DELETE ALL DATA</span> to confirm:
              </label>
              <Input
                id="delete-all-confirm-input"
                value={confirmationText}
                onChange={(e) => setConfirmationText(e.target.value)}
                placeholder="DELETE ALL DATA"
                className="h-9 font-mono"
              />
            </div>

            {error && (
              <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleting}
                onClick={() => setShowModal(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="bg-rose-600 text-white hover:bg-rose-700"
                disabled={deleting || confirmationText.trim() !== "DELETE ALL DATA"}
                onClick={handleConfirmDelete}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting ? "Deleting..." : "Permanently Delete All Data"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
