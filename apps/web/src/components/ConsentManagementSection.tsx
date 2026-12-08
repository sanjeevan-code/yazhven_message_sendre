import { useEffect, useState } from "react";
import { ShieldCheck, Upload, CheckSquare } from "lucide-react";
import { api } from "@/lib/api";
import { displayPhoneFormat } from "@/lib/phone";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface ConsentSummary {
  totalBusinesses: number;
  optedInBusinesses: number;
  withoutConsent: number;
  suppressedBusinesses: number;
  invalidPhones: number;
  eligibleRecipients: number;
}

interface ConsentBusinessRow {
  id: string;
  name: string;
  phone: string | null;
  category: string;
  leadScore: number;
  whatsappOptIn: boolean;
  consentSource: string | null;
  consentTimestamp: string | null;
  consentEvidence: string | null;
  suppressed: boolean;
  validPhone: boolean;
  eligible: boolean;
}

interface CsvPreviewRow {
  rowNumber: number;
  rawPhone: string;
  normalizedPhone: string | null;
  matchedBusinessName: string | null;
  consentSource: string;
  consentDate: string;
  status: "VALID" | "INVALID" | "SUPPRESSED" | "UNMATCHED";
  reason: string | null;
}

interface CsvPreviewResult {
  summary: {
    totalRows: number;
    validMatches: number;
    invalidOrRejected: number;
    suppressed: number;
    unmatched: number;
  };
  rows: CsvPreviewRow[];
}

export function ConsentManagementSection({
  onConsentUpdated
}: {
  onConsentUpdated?: () => void;
}) {
  const [summary, setSummary] = useState<ConsentSummary | null>(null);
  const [rows, setRows] = useState<ConsentBusinessRow[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "opted_in" | "without_consent" | "suppressed"
  >("all");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [consentSource, setConsentSource] = useState("Inbound WhatsApp inquiry");
  const [consentDate, setConsentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [consentEvidence, setConsentEvidence] = useState("");
  const [bulkConfirmed, setBulkConfirmed] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [consentFeedback, setConsentFeedback] = useState<string | null>(null);

  const [csvText, setCsvText] = useState("");
  const [csvPreview, setCsvPreview] = useState<CsvPreviewResult | null>(null);
  const [csvConfirmed, setCsvConfirmed] = useState(false);
  const [csvWorking, setCsvWorking] = useState(false);

  async function loadConsentData(targetPage = page) {
    try {
      const [sumRes, listRes] = await Promise.all([
        api.get("/consent/summary"),
        api.get("/consent/businesses", {
          params: {
            search,
            category: categoryFilter,
            consentStatus: statusFilter,
            page: targetPage,
            limit: 10
          }
        })
      ]);
      setSummary(sumRes.data);
      setRows(listRes.data.items ?? []);
      setCategories(listRes.data.categories ?? []);
      setTotalPages(listRes.data.pagination?.totalPages ?? 1);
    } catch {
      // Keep current state on transient failure
    }
  }

  useEffect(() => {
    void loadConsentData(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, categoryFilter, statusFilter, page]);

  function toggleSelectAllOnPage() {
    const selectable = rows.filter((r) => r.validPhone && !r.suppressed).map((r) => r.id);
    const allSelected = selectable.length > 0 && selectable.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !selectable.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...selectable])));
    }
  }

  function toggleRow(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleBulkSave() {
    if (!bulkConfirmed || selectedIds.length === 0) return;
    setBulkSaving(true);
    setConsentFeedback(null);
    try {
      const res = await api.post("/consent/bulk", {
        businessIds: selectedIds,
        consentSource,
        consentDate,
        consentEvidence: consentEvidence.trim() || undefined,
        confirmed: true
      });
      setConsentFeedback(
        `Recorded opt-in for ${res.data.updatedCount} business(es) (${res.data.skippedCount ?? 0} skipped).`
      );
      setSelectedIds([]);
      setBulkConfirmed(false);
      await loadConsentData(page);
      onConsentUpdated?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Bulk consent recording failed";
      setConsentFeedback(msg);
    } finally {
      setBulkSaving(false);
    }
  }

  async function handleCsvFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setCsvPreview(null);
    setCsvConfirmed(false);
  }

  async function handleCsvPreview() {
    if (!csvText.trim()) return;
    setCsvWorking(true);
    setConsentFeedback(null);
    try {
      const res = await api.post("/consent/csv-preview", { csvText });
      setCsvPreview(res.data);
      setCsvConfirmed(false);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "CSV preview failed";
      setConsentFeedback(msg);
    } finally {
      setCsvWorking(false);
    }
  }

  async function handleCsvImport() {
    if (!csvConfirmed || !csvText.trim()) return;
    setCsvWorking(true);
    setConsentFeedback(null);
    try {
      const res = await api.post("/consent/csv-import", {
        csvText,
        confirmed: true
      });
      setConsentFeedback(
        `CSV import complete: ${res.data.importedCount} opted-in, ${res.data.rejectedCount} rejected, ${res.data.skippedSuppressedCount} suppressed, ${res.data.unmatchedCount} unmatched.`
      );
      setCsvPreview(null);
      setCsvText("");
      setCsvConfirmed(false);
      await loadConsentData(page);
      onConsentUpdated?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "CSV import failed";
      setConsentFeedback(msg);
    } finally {
      setCsvWorking(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-sky-500" />
          Eligibility &amp; Consent Management
        </CardTitle>
        <CardDescription>
          Record verified WhatsApp opt-in consent via bulk selection or CSV import. Publicly listed
          phone numbers are never opted in automatically.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Total Businesses</div>
              <div className="text-lg font-semibold text-slate-900">{summary.totalBusinesses}</div>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">WhatsApp Opted-In</div>
              <div className="text-lg font-semibold text-emerald-700">
                {summary.optedInBusinesses}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Without Consent</div>
              <div className="text-lg font-semibold text-slate-900">{summary.withoutConsent}</div>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Suppressed</div>
              <div className="text-lg font-semibold text-rose-700">
                {summary.suppressedBusinesses}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Invalid Phone</div>
              <div className="text-lg font-semibold text-amber-700">{summary.invalidPhones}</div>
            </div>
            <div className="rounded-md border border-sky-200 bg-sky-50 p-3">
              <div className="text-sky-700">Eligible Recipients</div>
              <div className="text-lg font-semibold text-sky-900">
                {summary.eligibleRecipients}
              </div>
            </div>
          </div>
        )}

        {consentFeedback && (
          <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 font-medium">
            {consentFeedback}
          </div>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search name, phone, category..."
              className="h-9 max-w-xs"
            />
            <select
              value={categoryFilter}
              onChange={(e) => {
                setPage(1);
                setCategoryFilter(e.target.value);
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(
                  e.target.value as "all" | "opted_in" | "without_consent" | "suppressed"
                );
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="all">All Consent Statuses</option>
              <option value="opted_in">Opted-In</option>
              <option value="without_consent">Without Consent</option>
              <option value="suppressed">Suppressed</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-500 uppercase">
                  <th className="p-2.5">
                    <input
                      type="checkbox"
                      onChange={toggleSelectAllOnPage}
                      checked={
                        rows.some((r) => r.validPhone && !r.suppressed) &&
                        rows
                          .filter((r) => r.validPhone && !r.suppressed)
                          .every((r) => selectedIds.includes(r.id))
                      }
                    />
                  </th>
                  <th className="p-2.5">Business Name</th>
                  <th className="p-2.5">Phone</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5">Score</th>
                  <th className="p-2.5">Consent Status</th>
                  <th className="p-2.5">Source</th>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Evidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-slate-500">
                      No businesses match your consent filters.
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          disabled={!r.validPhone || r.suppressed}
                          checked={selectedIds.includes(r.id)}
                          onChange={() => toggleRow(r.id)}
                        />
                      </td>
                      <td className="p-2.5 font-medium text-slate-900">{r.name}</td>
                      <td className="p-2.5 text-slate-700">{displayPhoneFormat(r.phone)}</td>
                      <td className="p-2.5 text-slate-600">{r.category}</td>
                      <td className="p-2.5 text-slate-700">{r.leadScore}</td>
                      <td className="p-2.5">
                        {r.suppressed ? (
                          <Badge variant="danger">Suppressed</Badge>
                        ) : r.whatsappOptIn ? (
                          <Badge variant="success">Opted-In</Badge>
                        ) : (
                          <Badge variant="default">No Consent</Badge>
                        )}
                      </td>
                      <td className="p-2.5 text-slate-600">{r.consentSource || "—"}</td>
                      <td className="p-2.5 text-slate-600">
                        {r.consentTimestamp
                          ? new Date(r.consentTimestamp).toLocaleDateString()
                          : "—"}
                      </td>
                      <td className="p-2.5 text-slate-600">{r.consentEvidence || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
          <div className="rounded-md border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
              <CheckSquare className="h-4 w-4 text-sky-500" />
              Bulk Consent Recording ({selectedIds.length} selected)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input
                value={consentSource}
                onChange={(e) => setConsentSource(e.target.value)}
                placeholder="Consent source (e.g. Website form)"
                className="h-9"
              />
              <Input
                type="date"
                value={consentDate}
                onChange={(e) => setConsentDate(e.target.value)}
                className="h-9"
              />
            </div>
            <Input
              value={consentEvidence}
              onChange={(e) => setConsentEvidence(e.target.value)}
              placeholder="Evidence / reference ID (optional)"
              className="h-9"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={bulkConfirmed}
                onChange={(e) => setBulkConfirmed(e.target.checked)}
              />
              I confirm that the selected businesses have genuinely provided WhatsApp opt-in consent.
            </label>
            <Button
              type="button"
              size="sm"
              disabled={bulkSaving || !bulkConfirmed || selectedIds.length === 0}
              onClick={handleBulkSave}
            >
              {bulkSaving ? "Saving..." : `Record Consent (${selectedIds.length})`}
            </Button>
          </div>

          <div className="rounded-md border border-slate-200 p-4 space-y-3 bg-slate-50/50">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
              <Upload className="h-4 w-4 text-sky-500" />
              CSV Consent Import
            </div>
            <p className="text-xs text-slate-500">
              Required columns: <code>phone, consentSource, consentDate</code>. Optional:{" "}
              <code>businessName, consentEvidence</code>.
            </p>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="text-xs" />
            <textarea
              rows={3}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setCsvPreview(null);
              }}
              placeholder="phone,consentSource,consentDate,businessName,consentEvidence&#10;+919876543210,Website form,2026-12-06,Care Hospital,Form #104"
              className="w-full rounded-md border border-slate-200 bg-white p-2 text-xs font-mono"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={csvWorking || !csvText.trim()}
                onClick={handleCsvPreview}
              >
                Preview CSV
              </Button>
              {csvPreview && csvPreview.summary.validMatches > 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={csvWorking || !csvConfirmed}
                  onClick={handleCsvImport}
                >
                  Confirm &amp; Import ({csvPreview.summary.validMatches})
                </Button>
              )}
            </div>
            {csvPreview && (
              <div className="space-y-2 text-xs">
                <div className="text-slate-700 font-medium">
                  Valid matches: {csvPreview.summary.validMatches} · Invalid:{" "}
                  {csvPreview.summary.invalidOrRejected} · Suppressed:{" "}
                  {csvPreview.summary.suppressed} · Unmatched: {csvPreview.summary.unmatched}
                </div>
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={csvConfirmed}
                    onChange={(e) => setCsvConfirmed(e.target.checked)}
                  />
                  Confirm importing {csvPreview.summary.validMatches} matched opt-in record(s)
                </label>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
