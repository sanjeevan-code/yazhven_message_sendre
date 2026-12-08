import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Building2, Search, Globe } from "lucide-react";
import { api, type BusinessRecord, type CategorySummary } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

export function AllBusinessesPage() {
  const [loading, setLoading] = useState(true);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [hasWebsite, setHasWebsite] = useState<"all" | "false" | "true">("all");
  const [hasPhone, setHasPhone] = useState<"all" | "true">("all");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    api
      .get("/categories")
      .then((res) => setCategories(res.data.categories ?? []))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await api.get("/businesses", {
          params: {
            search: search || undefined,
            category: category !== "all" ? category : undefined,
            hasWebsite,
            hasPhone,
            page,
            limit: 20
          }
        });
        if (!active) return;
        setBusinesses(res.data.items ?? []);
        setTotalPages(res.data.pagination?.totalPages ?? 1);
        setTotal(res.data.pagination?.total ?? 0);
      } catch {
        if (!active) return;
        setBusinesses([]);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [search, category, hasWebsite, hasPhone, page]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">All Businesses</h1>
        <p className="text-sm text-slate-500 mt-1">
          Browse, filter, and prioritize deduplicated business leads stored in PostgreSQL.
        </p>
      </div>

      <Card>
        <CardContent className="pt-5">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="relative md:col-span-2">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <Input
                value={search}
                onChange={(e) => {
                  setPage(1);
                  setSearch(e.target.value);
                }}
                placeholder="Search by business name, city, phone..."
                className="pl-9"
              />
            </div>

            <select
              value={category}
              onChange={(e) => {
                setPage(1);
                setCategory(e.target.value);
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name} ({cat.totalBusinesses})
                </option>
              ))}
            </select>

            <select
              value={hasWebsite}
              onChange={(e) => {
                setPage(1);
                setHasWebsite(e.target.value as "all" | "false" | "true");
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <option value="all">All Website Status</option>
              <option value="false">No Website Only</option>
              <option value="true">Has Website Only</option>
            </select>

            <select
              value={hasPhone}
              onChange={(e) => {
                setPage(1);
                setHasPhone(e.target.value as "all" | "true");
              }}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <option value="all">All Phone Status</option>
              <option value="true">Has Phone Number Only</option>
            </select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-sky-500" />
            Businesses ({total})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : businesses.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-md">
              <Globe className="h-8 w-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">No businesses match your filters</p>
              <p className="text-xs text-slate-500 mt-1">
                Try clearing your filters or run a new Lead Discovery search.
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500 uppercase">
                      <th className="py-2.5 pr-4">Business</th>
                      <th className="py-2.5 pr-4">Category</th>
                      <th className="py-2.5 pr-4">Location</th>
                      <th className="py-2.5 pr-4">Phone</th>
                      <th className="py-2.5 pr-4">Website</th>
                      <th className="py-2.5 pr-4">Source</th>
                      <th className="py-2.5 pr-4">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {businesses.map((biz) => (
                      <tr key={biz.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 pr-4 font-medium text-sky-700">
                          <Link to={`/businesses/${biz.id}`} className="hover:underline">
                            {biz.name}
                          </Link>
                        </td>
                        <td className="py-3 pr-4 text-slate-600">{biz.category}</td>
                        <td className="py-3 pr-4 text-slate-600">
                          {[biz.city, biz.state].filter(Boolean).join(", ") || "—"}
                        </td>
                        <td className="py-3 pr-4 text-slate-600">{biz.phone ?? "—"}</td>
                        <td className="py-3 pr-4">
                          {biz.hasWebsite && biz.website ? (
                            <a
                              href={biz.website}
                              target="_blank"
                              rel="noreferrer"
                              className="text-sky-600 hover:underline text-xs"
                            >
                              Visit site
                            </a>
                          ) : (
                            <Badge variant="default">No Website</Badge>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge variant="secondary">{biz.source}</Badge>
                        </td>
                        <td className="py-3 pr-4 font-semibold text-slate-800">{biz.leadScore}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-slate-100 mt-4">
                <span className="text-xs text-slate-500">
                  Page {page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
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
