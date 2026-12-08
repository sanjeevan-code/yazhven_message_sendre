import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Loader2, Globe, Phone, AlertCircle, History } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface DiscoverySearch {
  id: string;
  placeName: string;
  status: string;
  progress?: number;
  stageMessage?: string | null;
  errorMessage?: string | null;
  totalFound?: number;
  totalValid?: number;
  totalDuplicates?: number;
  totalRejected?: number;
  createdAt?: string;
}

interface BusinessRow {
  id: string;
  name: string;
  phone: string | null;
  website: string | null;
  websiteStatus?: string | null;
  category: string | null;
  leadScore: number | null;
}

interface CategoryItem {
  id: string;
  name: string;
}

const TERMINAL_STATUSES = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export function FindBusinessesPage() {
  const [placeName, setPlaceName] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [recentSearches, setRecentSearches] = useState<DiscoverySearch[]>([]);
  const [activeSearch, setActiveSearch] = useState<DiscoverySearch | null>(null);
  const [businesses, setBusinesses] = useState<BusinessRow[]>([]);
  const [activeCategoryTab, setActiveCategoryTab] = useState<string>("ALL");
  const [searching, setSearching] = useState(false);
  const [loadingBusinesses, setLoadingBusinesses] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadCategoriesAndHistory() {
    try {
      const [catRes, histRes] = await Promise.all([
        api.get("/categories").catch(() => ({ data: { categories: [] } })),
        api.get("/search-history", { params: { limit: 15 } }).catch(() => ({ data: { searches: [] } }))
      ]);
      const cats = catRes.data?.categories ?? catRes.data ?? [];
      if (Array.isArray(cats)) setCategories(cats);
      const hist = histRes.data?.searches ?? histRes.data?.history ?? histRes.data ?? [];
      if (Array.isArray(hist)) setRecentSearches(hist);
    } catch {
      // non-fatal
    }
  }

  async function loadBusinesses() {
    setLoadingBusinesses(true);
    try {
      const res = await api.get("/businesses", { params: { limit: 100, page: 1 } });
      const rows = res.data?.businesses ?? res.data?.items ?? [];
      setBusinesses(Array.isArray(rows) ? rows : []);
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to load businesses"
      );
    } finally {
      setLoadingBusinesses(false);
    }
  }

  useEffect(() => {
    loadCategoriesAndHistory();
    loadBusinesses();
  }, []);

  useEffect(() => {
    if (!activeSearch || TERMINAL_STATUSES.has(activeSearch.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await api.get(`/discovery/${activeSearch.id}`);
        const updated: DiscoverySearch = res.data?.search ?? res.data;
        setActiveSearch(updated);
        if (TERMINAL_STATUSES.has(updated.status)) {
          loadBusinesses();
          loadCategoriesAndHistory();
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [activeSearch]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = placeName.trim();
    if (!trimmed) {
      setError("Please enter a place name (e.g., Austin, TX)");
      return;
    }
    setError(null);
    setSearching(true);
    try {
      const payload: Record<string, unknown> = { placeName: trimmed };
      if (selectedCategory) {
        payload.categoryNames = [selectedCategory];
      }
      const res = await api.post("/discovery/search", payload);
      const search: DiscoverySearch = res.data?.search ?? res.data;
      setActiveSearch(search);
      loadCategoriesAndHistory();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to start discovery search"
      );
    } finally {
      setSearching(false);
    }
  }

  async function handleSelectRecent(searchId: string) {
    if (!searchId) return;
    setError(null);
    try {
      const res = await api.get(`/discovery/${searchId}`);
      const search: DiscoverySearch = res.data?.search ?? res.data;
      setActiveSearch(search);
    } catch {
      setError("Could not load selected search");
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, BusinessRow[]>();
    for (const b of businesses) {
      const cat = b.category?.trim() || "Uncategorized";
      const list = map.get(cat) ?? [];
      list.push(b);
      map.set(cat, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [businesses]);

  const visibleBusinesses = useMemo(() => {
    if (activeCategoryTab === "ALL") return businesses;
    return businesses.filter((b) => (b.category?.trim() || "Uncategorized") === activeCategoryTab);
  }, [businesses, activeCategoryTab]);

  const progressPct = Math.min(100, Math.max(0, activeSearch?.progress ?? (activeSearch?.status === "COMPLETED" ? 100 : 10)));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Find Businesses</h1>
          <p className="text-sm text-slate-500">
            Search a location to discover, clean, deduplicate, check websites, and score leads automatically.
          </p>
        </div>
        {recentSearches.length > 0 && (
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-400" />
            <select
              aria-label="Recent searches"
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-xs text-slate-700"
              defaultValue=""
              onChange={(e) => handleSelectRecent(e.target.value)}
            >
              <option value="">Recent searches...</option>
              {recentSearches.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.placeName} ({s.status})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
            <Input
              placeholder="Enter place name (e.g. Austin, TX or Koramangala, Bangalore)"
              value={placeName}
              onChange={(e) => setPlaceName(e.target.value)}
              className="flex-1"
            />
            <select
              aria-label="Category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-10 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 sm:w-52"
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <Button type="submit" disabled={searching}>
              {searching ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Search className="h-4 w-4 mr-2" />}
              Search
            </Button>
          </form>

          {error && (
            <div className="mt-3 flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {activeSearch && (
            <div className="mt-4 space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="font-medium text-slate-800">
                  {activeSearch.placeName} — <span className="text-sky-700">{activeSearch.status}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {activeSearch.stageMessage || "Processing..."}
                </div>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-sky-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 pt-1">
                <span>
                  Funnel: <strong>Found {activeSearch.totalFound ?? 0}</strong> &rarr;{" "}
                  <strong>{activeSearch.totalValid ?? 0} valid</strong> &rarr;{" "}
                  <strong>
                    {businesses.filter((b) => b.phone && /^\+?91[6-9]\d{9}$/.test(b.phone.replace(/\D/g, "").replace(/^91/, "+91"))).length} with mobile numbers
                  </strong>
                </span>
                <span>Duplicates: <strong>{activeSearch.totalDuplicates ?? 0}</strong></span>
                <span>Rejected: <strong>{activeSearch.totalRejected ?? 0}</strong></span>
                <span>Phones added from Google: <strong>{businesses.filter((b) => (b as { phoneSource?: string }).phoneSource === "google_places").length}</strong></span>
              </div>
              <div className="text-[11px] text-slate-500">
                Resolved area: <strong>{activeSearch.placeName}</strong> (geocoded bounding box)
              </div>
              {activeSearch.errorMessage && (
                <div className="text-xs text-rose-600 pt-1">{activeSearch.errorMessage}</div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Discovered Businesses ({businesses.length})</CardTitle>
            {loadingBusinesses && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-2">
            <button
              type="button"
              onClick={() => setActiveCategoryTab("ALL")}
              className={`rounded-full px-3 py-1 text-xs font-medium border ${
                activeCategoryTab === "ALL"
                  ? "bg-sky-50 border-sky-200 text-sky-700"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              All ({businesses.length})
            </button>
            {grouped.map(([cat, rows]) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategoryTab(cat)}
                className={`rounded-full px-3 py-1 text-xs font-medium border ${
                  activeCategoryTab === cat
                    ? "bg-sky-50 border-sky-200 text-sky-700"
                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {cat} ({rows.length})
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {visibleBusinesses.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              No businesses found yet. Run a search above to discover leads.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleBusinesses.map((b) => (
                <div key={b.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <Link
                      to={`/businesses/${b.id}`}
                      className="text-sm font-medium text-slate-900 hover:text-sky-600"
                    >
                      {b.name}
                    </Link>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Phone className="h-3 w-3" />
                        {b.phone || "No phone"}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Globe className="h-3 w-3" />
                        {b.websiteStatus || (b.website ? "Has website" : "No website")}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">{b.category || "Uncategorized"}</Badge>
                    <Badge variant={b.leadScore && b.leadScore >= 70 ? "default" : "secondary"}>
                      Score: {b.leadScore ?? 0}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
