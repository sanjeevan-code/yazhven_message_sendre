import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Building2,
  Globe,
  TrendingUp,
  Search,
  ArrowRight,
  AlertCircle
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from "recharts";
import {
  api,
  type BusinessRecord,
  type CategorySummary,
  type DiscoverySearchRecord
} from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

interface DashboardSummaryData {
  businessStats: {
    totalBusinesses: number;
    cleanedBusinesses: number;
    duplicateRecords: number;
    invalidRecords: number;
    withoutWebsite: number;
    averageLeadScore: number;
    averageDataQualityScore: number;
  };
  whatsappStats: {
    optedInBusinesses: number;
    eligibleRecipients: number;
    activeCampaigns: number;
    messagesSent: number;
    messagesDelivered: number;
    messagesFailed: number;
  };
  crmStats: {
    newLeads: number;
    qualifiedLeads: number;
    contactedLeads: number;
    followUpsDue: number;
    proposals: number;
    wonLeads: number;
    lostLeads: number;
    conversionRate: number;
  };
}

export function DashboardPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState({ total: 0, withoutWebsite: 0, averageLeadScore: 0 });
  const [dashSummary, setDashSummary] = useState<DashboardSummaryData | null>(null);
  const [topLeads, setTopLeads] = useState<BusinessRecord[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [recentSearches, setRecentSearches] = useState<DiscoverySearchRecord[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        setLoading(true);
        const [bizRes, catRes, histRes, dashRes] = await Promise.all([
          api.get("/businesses", { params: { hasWebsite: "false", limit: 6 } }),
          api.get("/categories"),
          api.get("/search-history"),
          api.get<DashboardSummaryData>("/dashboard/summary")
        ]);

        if (!active) return;
        setSummary(bizRes.data.summary ?? { total: 0, withoutWebsite: 0, averageLeadScore: 0 });
        setDashSummary(dashRes.data ?? null);
        setTopLeads(bizRes.data.items ?? []);
        setCategories((catRes.data.categories ?? []).slice(0, 8));
        setRecentSearches((histRes.data.searches ?? []).slice(0, 5));
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load dashboard metrics. Ensure the API and database are running."
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Dashboard</h1>
          <p className="text-sm text-slate-500 mt-1">
            Overview of discovered businesses, website gaps, and lead scoring metrics.
          </p>
        </div>
        <Link to="/discovery">
          <Button>
            <Search className="h-4 w-4" />
            New Place Discovery
          </Button>
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-sm text-amber-800">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <div>
            <p className="font-medium">Backend connection notice</p>
            <p className="text-amber-700 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-slate-500">
              Leads Without Website
            </CardTitle>
            <Globe className="h-4 w-4 text-sky-500" />
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="text-2xl font-bold text-slate-900">{summary.withoutWebsite}</div>
            )}
            <p className="text-xs text-slate-500 mt-1">Primary outreach targets</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-slate-500">Average Lead Score</CardTitle>
            <TrendingUp className="h-4 w-4 text-sky-500" />
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="text-2xl font-bold text-slate-900">
                {summary.averageLeadScore} / 100
              </div>
            )}
            <p className="text-xs text-slate-500 mt-1">Across no-website leads</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-slate-500">
              Active Categories
            </CardTitle>
            <Building2 className="h-4 w-4 text-sky-500" />
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="text-2xl font-bold text-slate-900">{categories.length}</div>
            )}
            <p className="text-xs text-slate-500 mt-1">Normalized industry groups</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-slate-500">Recent Searches</CardTitle>
            <Search className="h-4 w-4 text-sky-500" />
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="text-2xl font-bold text-slate-900">{recentSearches.length}</div>
            )}
            <p className="text-xs text-slate-500 mt-1">Geographic discovery runs</p>
          </CardContent>
        </Card>
      </div>

      {dashSummary && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-slate-800">
                Discovery &amp; Data Quality
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-slate-500">Total Businesses</div>
                <div className="font-semibold text-slate-900">
                  {dashSummary.businessStats.totalBusinesses}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Cleaned</div>
                <div className="font-semibold text-emerald-700">
                  {dashSummary.businessStats.cleanedBusinesses}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Duplicates / Invalid</div>
                <div className="font-semibold text-slate-900">
                  {dashSummary.businessStats.duplicateRecords} /{" "}
                  {dashSummary.businessStats.invalidRecords}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Avg Quality Score</div>
                <div className="font-semibold text-sky-700">
                  {dashSummary.businessStats.averageDataQualityScore} / 100
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-slate-800">
                WhatsApp &amp; Campaigns
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-slate-500">Opted-In / Eligible</div>
                <div className="font-semibold text-sky-700">
                  {dashSummary.whatsappStats.optedInBusinesses} /{" "}
                  {dashSummary.whatsappStats.eligibleRecipients}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Active Campaigns</div>
                <div className="font-semibold text-slate-900">
                  {dashSummary.whatsappStats.activeCampaigns}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Sent / Delivered</div>
                <div className="font-semibold text-emerald-700">
                  {dashSummary.whatsappStats.messagesSent} /{" "}
                  {dashSummary.whatsappStats.messagesDelivered}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Failed Messages</div>
                <div className="font-semibold text-rose-700">
                  {dashSummary.whatsappStats.messagesFailed}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-slate-800">
                CRM Conversion Pipeline
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-slate-500">New / Qualified</div>
                <div className="font-semibold text-slate-900">
                  {dashSummary.crmStats.newLeads} / {dashSummary.crmStats.qualifiedLeads}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Contacted / Proposals</div>
                <div className="font-semibold text-slate-900">
                  {dashSummary.crmStats.contactedLeads} / {dashSummary.crmStats.proposals}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Won / Lost</div>
                <div className="font-semibold text-emerald-700">
                  {dashSummary.crmStats.wonLeads} /{" "}
                  <span className="text-rose-700">{dashSummary.crmStats.lostLeads}</span>
                </div>
              </div>
              <div>
                <div className="text-slate-500">Follow-Ups Due / Rate</div>
                <div className="font-semibold text-sky-700">
                  {dashSummary.crmStats.followUpsDue} · {dashSummary.crmStats.conversionRate}%
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Charts + Recent Searches */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Businesses by Category</CardTitle>
            <CardDescription>
              Total discovered businesses vs. businesses without a website
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-64 w-full" />
            ) : categories.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-md bg-slate-50/50 p-6">
                <p className="text-sm font-medium text-slate-700">No category data yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Run a discovery search for a location like "Hosur, Tamil Nadu" to populate charts.
                </p>
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categories}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-15} textAnchor="end" height={55} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="totalBusinesses" name="Total" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="withoutWebsite" name="No Website" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Discovery Runs</CardTitle>
            <CardDescription>Latest geographic scans</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : recentSearches.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No discovery searches yet.
              </div>
            ) : (
              <div className="space-y-3">
                {recentSearches.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-3 rounded-md border border-slate-200 bg-slate-50/50"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {item.placeName}
                      </p>
                      <p className="text-xs text-slate-500">
                        {item.newSaved} new · {item.withoutWebsiteCount} no website
                      </p>
                    </div>
                    <Badge
                      variant={
                        item.status === "COMPLETED"
                          ? "success"
                          : item.status === "FAILED"
                            ? "danger"
                            : "default"
                      }
                    >
                      {item.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top Leads Without Website */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Top High-Potential Leads (No Website)</CardTitle>
            <CardDescription>
              Businesses ranked by lead score and contact completeness
            </CardDescription>
          </div>
          <Link to="/businesses" className="text-sm text-sky-600 hover:text-sky-700 inline-flex items-center gap-1 font-medium">
            View all <ArrowRight className="h-4 w-4" />
          </Link>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : topLeads.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
              No leads discovered yet. Start from the Lead Discovery page.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500 uppercase">
                    <th className="py-2.5 pr-4">Business</th>
                    <th className="py-2.5 pr-4">Category</th>
                    <th className="py-2.5 pr-4">City</th>
                    <th className="py-2.5 pr-4">Phone</th>
                    <th className="py-2.5 pr-4">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topLeads.map((biz) => (
                    <tr key={biz.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 pr-4 font-medium text-slate-900">{biz.name}</td>
                      <td className="py-3 pr-4 text-slate-600">{biz.category}</td>
                      <td className="py-3 pr-4 text-slate-600">{biz.city ?? "—"}</td>
                      <td className="py-3 pr-4 text-slate-600">{biz.phone ?? "—"}</td>
                      <td className="py-3 pr-4">
                        <Badge variant="default">{biz.leadScore}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
