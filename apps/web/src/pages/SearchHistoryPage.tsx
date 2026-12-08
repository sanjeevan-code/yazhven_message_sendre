import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { api, type DiscoverySearchRecord } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

export function SearchHistoryPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searches, setSearches] = useState<DiscoverySearchRecord[]>([]);
  const [locationFilter, setLocationFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .get("/search-history", {
        params: {
          page,
          limit: 15,
          location: locationFilter,
          status: statusFilter,
          dateFrom,
          dateTo
        }
      })
      .then((res) => {
        if (!active) return;
        setSearches(res.data.items ?? res.data.searches ?? []);
        setTotalPages(res.data.totalPages ?? 1);
        setTotal(res.data.total ?? 0);
      })
      .catch(() => {
        if (!active) return;
        setSearches([]);
        setError("Failed to load discovery history.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, locationFilter, statusFilter, dateFrom, dateTo]);

  function handleResetFilters() {
    setLocationFilter("");
    setStatusFilter("ALL");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Search History</h1>
        <p className="text-sm text-slate-500 mt-1">
          Audit log of all geographic discovery jobs, status, and deduplication counts.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-sky-500" />
            Discovery Jobs ({total})
          </CardTitle>
          <CardDescription>Recent location scans processed by the BullMQ worker.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={locationFilter}
              onChange={(e) => {
                setPage(1);
                setLocationFilter(e.target.value);
              }}
              placeholder="Filter by location..."
              className="h-9 max-w-xs"
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="ALL">All Statuses</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="DISCOVERING">DISCOVERING</option>
              <option value="PAUSED">PAUSED</option>
              <option value="FAILED">FAILED</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setPage(1);
                setDateFrom(e.target.value);
              }}
              className="h-9 w-36"
            />
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setPage(1);
                setDateTo(e.target.value);
              }}
              className="h-9 w-36"
            />
            <Button type="button" variant="outline" size="sm" onClick={handleResetFilters}>
              Clear
            </Button>
          </div>

          {error && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : searches.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-md text-sm text-slate-500">
              No discovery searches match your filters.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500 uppercase">
                      <th className="py-2.5 pr-4">Place Name</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Found</th>
                      <th className="py-2.5 pr-4">New Saved</th>
                      <th className="py-2.5 pr-4">Duplicates</th>
                      <th className="py-2.5 pr-4">No Website</th>
                      <th className="py-2.5 pr-4">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {searches.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/80">
                        <td className="py-3 pr-4 font-medium text-slate-900">{s.placeName}</td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              s.status === "COMPLETED"
                                ? "success"
                                : s.status === "FAILED"
                                  ? "danger"
                                  : "default"
                            }
                          >
                            {s.status}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 text-slate-700">{s.totalFound}</td>
                        <td className="py-3 pr-4 text-slate-700">{s.newSaved}</td>
                        <td className="py-3 pr-4 text-slate-500">{s.duplicatesSkipped}</td>
                        <td className="py-3 pr-4 text-sky-700 font-medium">
                          {s.withoutWebsiteCount}
                        </td>
                        <td className="py-3 pr-4 text-slate-500">
                          {new Date(s.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-600 pt-2">
                <span>
                  Page {page} of {totalPages} ({total} total)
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
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
