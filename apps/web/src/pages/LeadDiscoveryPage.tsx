import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Compass, MapPin, Loader2, CheckCircle2, AlertCircle, XCircle, Pause, Play, Map as MapIcon, List, Sparkles } from "lucide-react";
import { api, type BusinessRecord, type DiscoverySearchRecord } from "@/lib/api";
import { displayPhoneFormat } from "@/lib/phone";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BusinessMapView } from "@/components/discovery/BusinessMapView";

interface DiscoverySummary {
  totalBusinesses: number;
  withWebsite: number;
  withoutWebsite: number;
  withPhone: number;
  withEmail: number;
  qualifiedLeads: number;
  failedTasks: number;
  categoriesBeingProcessed: string[];
  categories: Array<{ name: string; count: number }>;
}

interface CleaningSummary {
  totalRaw: number;
  cleanValid: number;
  validIncomplete: number;
  duplicates: number;
  invalid: number;
  needsReview: number;
  readyToSave: number;
  qualityDistribution: {
    high: number;
    medium: number;
    low: number;
  };
}

interface RawDiscoveryRecordItem {
  id: string;
  rawName: string;
  rawPhone: string | null;
  rawEmail: string | null;
  rawWebsite: string | null;
  cleaningStatus: "CLEAN_VALID" | "VALID_INCOMPLETE" | "DUPLICATE" | "INVALID" | "NEEDS_REVIEW";
  dataQualityScore: number;
  validationErrors: string[];
  duplicateReason: string | null;
}

const TERMINAL_STATUSES = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export function LeadDiscoveryPage() {
  const [placeName, setPlaceName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [activeSearch, setActiveSearch] = useState<DiscoverySearchRecord | null>(null);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [summary, setSummary] = useState<DiscoverySummary | null>(null);
  const [cleaningSummary, setCleaningSummary] = useState<CleaningSummary | null>(null);
  const [rawRecords, setRawRecords] = useState<RawDiscoveryRecordItem[]>([]);
  const [cleaningFilter, setCleaningFilter] = useState<string>("ALL");
  const [sourceCoverage, setSourceCoverage] = useState<string | null>(null);
  const [cachedNotice, setCachedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "map">("list");

  // P2.2: Category selection during discovery
  const [availableCategories, setAvailableCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);

  // P2.4: Discovery results filtering & pagination
  const [bizPage, setBizPage] = useState(1);
  const [bizTotalPages, setBizTotalPages] = useState(1);
  const [bizTotal, setBizTotal] = useState(0);
  const [bizCategoryFilter, setBizCategoryFilter] = useState("");
  const [bizMinLeadScore, setBizMinLeadScore] = useState(0);
  const [bizMinQualityScore, setBizMinQualityScore] = useState(0);
  const [bizWebsiteFilter, setBizWebsiteFilter] = useState<"all" | "has_website" | "no_website">("all");

  useEffect(() => {
    api
      .get("/categories")
      .then((res) => setAvailableCategories(res.data.categories ?? []))
      .catch(() => setAvailableCategories([]));
  }, []);

  useEffect(() => {
    if (!activeSearch || TERMINAL_STATUSES.has(activeSearch.status)) {
      return;
    }

    const timer = setInterval(async () => {
      try {
        const res = await api.get(`/discovery/${activeSearch.id}`);
        const updated: DiscoverySearchRecord = res.data.search;
        setActiveSearch(updated);
        setBusinesses(res.data.businesses ?? []);
        setSummary(res.data.summary ?? null);
        setCleaningSummary(res.data.cleaningSummary ?? null);
        setRawRecords(res.data.rawRecords ?? []);
        setSourceCoverage(res.data.sourceCoverage ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to poll discovery status");
      }
    }, 1500);

    return () => clearInterval(timer);
  }, [activeSearch]);

  async function handleStartDiscovery(e: React.FormEvent) {
    e.preventDefault();
    if (!placeName.trim()) return;

    setSubmitting(true);
    setError(null);
    setCachedNotice(null);
    setBusinesses([]);
    setSummary(null);
    setCleaningSummary(null);
    setRawRecords([]);
    setSourceCoverage(null);

    try {
      const res = await api.post("/discovery/search", {
        placeName: placeName.trim(),
        categoryIds: selectedCategoryIds
      });
      const search: DiscoverySearchRecord = res.data.search;
      setActiveSearch(search);
      setBizPage(1);

      if (res.data.cached) {
        setCachedNotice("Loaded recent cached discovery results from the last 24 hours.");
        const detailRes = await api.get(`/discovery/${search.id}`);
        setBusinesses(detailRes.data.businesses ?? []);
        setBizTotal(detailRes.data.pagination?.total ?? (detailRes.data.businesses ?? []).length);
        setBizTotalPages(detailRes.data.pagination?.totalPages ?? 1);
        setSummary(detailRes.data.summary ?? null);
        setCleaningSummary(detailRes.data.cleaningSummary ?? null);
        setRawRecords(detailRes.data.rawRecords ?? []);
        setSourceCoverage(detailRes.data.sourceCoverage ?? null);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not start discovery. Verify API, PostgreSQL, and Redis are running."
      );
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (!activeSearch) return;
    let active = true;
    api
      .get(`/discovery/${activeSearch.id}`, {
        params: {
          page: bizPage,
          limit: 25,
          category: bizCategoryFilter,
          minLeadScore: bizMinLeadScore,
          minQualityScore: bizMinQualityScore,
          websiteStatus: bizWebsiteFilter
        }
      })
      .then((res) => {
        if (!active) return;
        setBusinesses(res.data.businesses ?? []);
        setBizTotal(res.data.pagination?.total ?? (res.data.businesses ?? []).length);
        setBizTotalPages(res.data.pagination?.totalPages ?? 1);
      })
      .catch(() => {
        // Keep existing state on transient poll error
      });
    return () => {
      active = false;
    };
  }, [
    activeSearch,
    bizPage,
    bizCategoryFilter,
    bizMinLeadScore,
    bizMinQualityScore,
    bizWebsiteFilter
  ]);

  async function handlePause() {
    if (!activeSearch) return;
    try {
      const res = await api.post(`/discovery/${activeSearch.id}/pause`);
      setActiveSearch(res.data.search);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to pause search");
    }
  }

  async function handleResume() {
    if (!activeSearch) return;
    try {
      const res = await api.post(`/discovery/${activeSearch.id}/resume`);
      setActiveSearch(res.data.search);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to resume search");
    }
  }

  async function handleCancel() {
    if (!activeSearch) return;
    try {
      const res = await api.post(`/discovery/${activeSearch.id}/cancel`);
      setActiveSearch(res.data.search);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel search");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Lead Discovery</h1>
        <p className="text-sm text-slate-500 mt-1">
          Enter a place name to discover businesses across all supported categories using
          OpenStreetMap &amp; Overpass API.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-sky-500" />
            Find Businesses by Location
          </CardTitle>
          <CardDescription>
            One location input — LeadFlow automatically resolves boundaries and discovers all
            available categories.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleStartDiscovery} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <MapPin className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <Input
                value={placeName}
                onChange={(e) => setPlaceName(e.target.value)}
                placeholder="e.g., Hosur, Tamil Nadu, India"
                className="pl-9"
                disabled={submitting}
              />
            </div>
            <Button type="submit" disabled={submitting || placeName.trim().length < 2}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Starting...
                </>
              ) : (
                "Start Discovery"
              )}
            </Button>
          </form>

          {availableCategories.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  Optional: Filter by Business Categories ({selectedCategoryIds.length} selected)
                </span>
                {selectedCategoryIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryIds([])}
                    className="text-sky-700 hover:underline"
                  >
                    Clear categories
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {availableCategories.map((cat) => {
                  const selected = selectedCategoryIds.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setSelectedCategoryIds((prev) =>
                          selected ? prev.filter((id) => id !== cat.id) : [...prev, cat.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                        selected
                          ? "border-sky-500 bg-sky-50 text-sky-800 font-medium"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {cachedNotice && (
            <div className="mt-4 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800">
              {cachedNotice}
            </div>
          )}
        </CardContent>
      </Card>

      {activeSearch && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-4">
              <div>
                <CardTitle>{activeSearch.placeName}</CardTitle>
                <CardDescription>
                  {activeSearch.displayName || "Resolving geographic boundaries..."}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {!TERMINAL_STATUSES.has(activeSearch.status) && activeSearch.status !== "PAUSED" && (
                  <Button variant="outline" size="sm" onClick={handlePause}>
                    <Pause className="h-3.5 w-3.5" />
                    Pause
                  </Button>
                )}
                {activeSearch.status === "PAUSED" && (
                  <Button variant="outline" size="sm" onClick={handleResume}>
                    <Play className="h-3.5 w-3.5" />
                    Resume
                  </Button>
                )}
                {!TERMINAL_STATUSES.has(activeSearch.status) && (
                  <Button variant="outline" size="sm" onClick={handleCancel}>
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </Button>
                )}
                <Badge
                  variant={
                    activeSearch.status === "COMPLETED"
                      ? "success"
                      : activeSearch.status === "FAILED" || activeSearch.status === "CANCELLED"
                        ? "danger"
                        : "default"
                  }
                >
                  {activeSearch.status}
                </Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex justify-between text-xs text-slate-600 mb-1.5">
                <span>{activeSearch.stageMessage || "Pending worker..."}</span>
                <span className="font-medium">{activeSearch.progress}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all duration-300"
                  style={{ width: `${activeSearch.progress}%` }}
                />
              </div>
            </div>

            {activeSearch.status === "FAILED" && activeSearch.errorMessage && (
              <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {activeSearch.errorMessage}
              </div>
            )}

            {summary && (
              <div className="space-y-4 pt-2">
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-3">
                    <div className="text-xs text-slate-500">Discovered</div>
                    <div className="text-lg font-semibold text-slate-900">
                      {summary.totalBusinesses}
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-3">
                    <div className="text-xs text-slate-500">Duplicates Removed</div>
                    <div className="text-lg font-semibold text-slate-900">
                      {activeSearch.duplicatesSkipped}
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-3">
                    <div className="text-xs text-slate-500">With Website</div>
                    <div className="text-lg font-semibold text-slate-900">
                      {summary.withWebsite}
                    </div>
                  </div>
                  <div className="rounded-md bg-sky-50 border border-sky-200 p-3">
                    <div className="text-xs text-sky-700">Without Website</div>
                    <div className="text-lg font-semibold text-sky-900">
                      {summary.withoutWebsite}
                    </div>
                  </div>
                  <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3">
                    <div className="text-xs text-emerald-700">Qualified Leads</div>
                    <div className="text-lg font-semibold text-emerald-900">
                      {summary.qualifiedLeads}
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-3">
                    <div className="text-xs text-slate-500">Failed Tasks</div>
                    <div className="text-lg font-semibold text-slate-900">
                      {summary.failedTasks}
                    </div>
                  </div>
                </div>

                {summary.categories.length > 0 && (
                  <div>
                    <div className="text-xs font-medium text-slate-600 mb-2">
                      Discovered Categories ({summary.categories.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {summary.categories.map((cat) => (
                        <Badge key={cat.name} variant="secondary">
                          {cat.name}: {cat.count}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {sourceCoverage && (
                  <p className="text-xs text-slate-500">Source coverage: {sourceCoverage}</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {cleaningSummary && cleaningSummary.totalRaw > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-sky-500" />
              Data Cleaning Summary
            </CardTitle>
            <CardDescription>
              Automatic cleaning, validation, quality scoring, and deduplication results.
              Quality distribution: High (≥75): {cleaningSummary.qualityDistribution.high} ·
              Medium (45–74): {cleaningSummary.qualityDistribution.medium} · Low (&lt;45):{" "}
              {cleaningSummary.qualityDistribution.low}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-slate-500">Total Raw</div>
                <div className="text-base font-semibold text-slate-900">
                  {cleaningSummary.totalRaw}
                </div>
              </div>
              <div className="rounded border border-emerald-200 bg-emerald-50 p-2.5">
                <div className="text-emerald-700">Clean &amp; Valid</div>
                <div className="text-base font-semibold text-emerald-900">
                  {cleaningSummary.cleanValid}
                </div>
              </div>
              <div className="rounded border border-sky-200 bg-sky-50 p-2.5">
                <div className="text-sky-700">Ready to Save</div>
                <div className="text-base font-semibold text-sky-900">
                  {cleaningSummary.readyToSave}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                <div className="text-slate-500">Duplicates</div>
                <div className="text-base font-semibold text-slate-900">
                  {cleaningSummary.duplicates}
                </div>
              </div>
              <div className="rounded border border-amber-200 bg-amber-50 p-2.5">
                <div className="text-amber-700">Needs Review</div>
                <div className="text-base font-semibold text-amber-900">
                  {cleaningSummary.needsReview}
                </div>
              </div>
              <div className="rounded border border-rose-200 bg-rose-50 p-2.5">
                <div className="text-rose-700">Invalid</div>
                <div className="text-base font-semibold text-rose-900">
                  {cleaningSummary.invalid}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {[
                { key: "ALL", label: "All" },
                { key: "CLEAN_VALID", label: "Clean" },
                { key: "VALID_INCOMPLETE", label: "Incomplete" },
                { key: "DUPLICATE", label: "Duplicates" },
                { key: "NEEDS_REVIEW", label: "Needs Review" },
                { key: "INVALID", label: "Invalid" }
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setCleaningFilter(tab.key)}
                  className={`px-2.5 py-1 rounded border ${
                    cleaningFilter === tab.key
                      ? "border-sky-500 bg-sky-50 text-sky-800 font-medium"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 rounded border border-slate-200">
              {rawRecords
                .filter((r) => cleaningFilter === "ALL" || r.cleaningStatus === cleaningFilter)
                .slice(0, 50)
                .map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        {r.rawName}{" "}
                        <span className="font-normal text-slate-500">
                          (Quality {r.dataQualityScore}/100 · {r.cleaningStatus})
                        </span>
                      </div>
                      {(r.duplicateReason || r.validationErrors.length > 0) && (
                        <div className="text-slate-500 truncate">
                          {r.duplicateReason || r.validationErrors.join("; ")}
                        </div>
                      )}
                    </div>
                    {r.cleaningStatus === "NEEDS_REVIEW" && (
                      <div className="flex gap-1 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs"
                          onClick={async () => {
                            await api.post(`/discovery/raw/${r.id}/review`, { action: "APPROVE" });
                            if (activeSearch) {
                              const refreshed = await api.get(`/discovery/${activeSearch.id}`);
                              setCleaningSummary(refreshed.data.cleaningSummary ?? null);
                              setRawRecords(refreshed.data.rawRecords ?? []);
                              setBusinesses(refreshed.data.businesses ?? []);
                            }
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs"
                          onClick={async () => {
                            await api.post(`/discovery/raw/${r.id}/review`, { action: "REJECT" });
                            if (activeSearch) {
                              const refreshed = await api.get(`/discovery/${activeSearch.id}`);
                              setCleaningSummary(refreshed.data.cleaningSummary ?? null);
                              setRawRecords(refreshed.data.rawRecords ?? []);
                            }
                          }}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      )}

      {businesses.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Discovered Businesses ({bizTotal || businesses.length})
            </CardTitle>
            <div className="flex items-center gap-1 rounded-md border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium ${
                  viewMode === "list"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
              <button
                type="button"
                onClick={() => setViewMode("map")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium ${
                  viewMode === "map"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <MapIcon className="h-3.5 w-3.5" />
                Map
              </button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={bizCategoryFilter}
                onChange={(e) => {
                  setBizPage(1);
                  setBizCategoryFilter(e.target.value);
                }}
                className="h-8 rounded border border-slate-200 bg-white px-2.5"
              >
                <option value="">All Categories</option>
                {availableCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={bizWebsiteFilter}
                onChange={(e) => {
                  setBizPage(1);
                  setBizWebsiteFilter(e.target.value as "all" | "has_website" | "no_website");
                }}
                className="h-8 rounded border border-slate-200 bg-white px-2.5"
              >
                <option value="all">All Website Statuses</option>
                <option value="no_website">No Website</option>
                <option value="has_website">Has Website</option>
              </select>
              <Input
                type="number"
                min={0}
                max={100}
                value={bizMinLeadScore}
                onChange={(e) => {
                  setBizPage(1);
                  setBizMinLeadScore(Math.max(0, Math.min(100, Number(e.target.value) || 0)));
                }}
                placeholder="Min Lead Score"
                className="h-8 w-32 text-xs"
              />
              <Input
                type="number"
                min={0}
                max={100}
                value={bizMinQualityScore}
                onChange={(e) => {
                  setBizPage(1);
                  setBizMinQualityScore(Math.max(0, Math.min(100, Number(e.target.value) || 0)));
                }}
                placeholder="Min Quality"
                className="h-8 w-32 text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => {
                  setBizCategoryFilter("");
                  setBizWebsiteFilter("all");
                  setBizMinLeadScore(0);
                  setBizMinQualityScore(0);
                  setBizPage(1);
                }}
              >
                Clear Filters
              </Button>
            </div>

            {viewMode === "map" ? (
              <BusinessMapView businesses={businesses} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500 uppercase">
                      <th className="py-2.5 pr-4">Name</th>
                      <th className="py-2.5 pr-4">Category</th>
                      <th className="py-2.5 pr-4">Phone</th>
                      <th className="py-2.5 pr-4">Email</th>
                      <th className="py-2.5 pr-4">Website</th>
                      <th className="py-2.5 pr-4">Lead Score</th>
                      <th className="py-2.5 pr-4">Quality Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {businesses.map((biz) => (
                      <tr key={biz.id} className="hover:bg-slate-50/80">
                        <td className="py-3 pr-4 font-medium text-sky-700">
                          <Link to={`/businesses/${biz.id}`} className="hover:underline">
                            {biz.name}
                          </Link>
                        </td>
                        <td className="py-3 pr-4 text-slate-600">{biz.category}</td>
                        <td className="py-3 pr-4 text-slate-600">
                          {displayPhoneFormat(biz.phone)}
                        </td>
                        <td className="py-3 pr-4 text-slate-600">{biz.email ?? "—"}</td>
                        <td className="py-3 pr-4">
                          {biz.hasWebsite ? (
                            <Badge variant="secondary">Has Website</Badge>
                          ) : (
                            <Badge variant="default">No Website</Badge>
                          )}
                        </td>
                        <td className="py-3 pr-4 font-semibold text-slate-800">{biz.leadScore}</td>
                        <td className="py-3 pr-4 text-sky-700 font-medium">
                          {biz.dataQualityScore ?? "—"} / 100
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-slate-600 pt-2">
              <span>
                Page {bizPage} of {bizTotalPages} ({bizTotal} matching)
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={bizPage <= 1}
                  onClick={() => setBizPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={bizPage >= bizTotalPages}
                  onClick={() => setBizPage((p) => Math.min(bizTotalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
