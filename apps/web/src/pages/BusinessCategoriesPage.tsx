import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Tags, Send, SlidersHorizontal } from "lucide-react";
import { api, type CategorySummary } from "@/lib/api";
import {
  WEBSITE_STATUS_OPTIONS,
  clampMinLeadScore,
  loadCommonCampaignSettings,
  saveCommonCampaignSettings,
  type WebsiteStatusFilter
} from "@/lib/whatsapp-campaign-settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

interface WhatsAppAccountOption {
  id: string;
  label: string;
  status: string;
}

interface TemplateOption {
  id: string;
  name: string;
  language: string;
  body: string;
  mediaAssetId?: string | null;
}

interface PendingCategorySend {
  category: CategorySummary;
  eligibleCount: number;
  totalInCategory: number;
  withoutOptIn: number;
}

export function BusinessCategoriesPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [accounts, setAccounts] = useState<WhatsAppAccountOption[]>([]);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);

  const initialSettings = loadCommonCampaignSettings();
  const [selectedAccountId, setSelectedAccountId] = useState(initialSettings.accountId);
  const [selectedTemplateId, setSelectedTemplateId] = useState(initialSettings.templateId);
  const [minLeadScore, setMinLeadScore] = useState<number>(initialSettings.minLeadScore);
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatusFilter>(
    initialSettings.websiteStatus
  );
  const [pendingSend, setPendingSend] = useState<PendingCategorySend | null>(null);
  const [confirmSendChecked, setConfirmSendChecked] = useState(false);
  const [sendingCategory, setSendingCategory] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<string | null>(null);

  useEffect(() => {
    saveCommonCampaignSettings({
      accountId: selectedAccountId,
      templateId: selectedTemplateId,
      minLeadScore,
      websiteStatus
    });
  }, [selectedAccountId, selectedTemplateId, minLeadScore, websiteStatus]);

  useEffect(() => {
    let active = true;
    Promise.all([api.get("/self-hosted-whatsapp/accounts"), api.get("/templates")])
      .then(([acctRes, tplRes]) => {
        if (!active) return;
        const loadedAccounts: WhatsAppAccountOption[] = acctRes.data.accounts ?? [];
        setAccounts(loadedAccounts);
        const connectedDefault = loadedAccounts.find((a) => a.status === "CONNECTED");
        if (connectedDefault) {
          setSelectedAccountId((prev) => prev || connectedDefault.id);
        }
        setTemplates(tplRes.data.templates ?? []);
      })
      .catch(() => {
        if (!active) return;
        setAccounts([]);
        setTemplates([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api
      .get("/categories", {
        params: { minLeadScore, websiteStatus }
      })
      .then((res) => {
        if (active) setCategories(res.data.categories ?? []);
      })
      .catch(() => {
        if (active) setCategories([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [minLeadScore, websiteStatus]);

  function openComposer(cat: CategorySummary) {
    const commonSettings = {
      accountId: selectedAccountId,
      templateId: selectedTemplateId,
      minLeadScore,
      websiteStatus
    };
    saveCommonCampaignSettings(commonSettings);
    navigate(`/whatsapp-messaging?categoryId=${encodeURIComponent(cat.id)}`, {
      state: { categoryId: cat.id, categoryName: cat.name, commonSettings }
    });
  }

  async function handleSendMessage(cat: CategorySummary) {
    const selectedAccount = accounts.find((a) => a.id === selectedAccountId);
    const selectedTemplate = templates.find((t) => t.id === selectedTemplateId);
    if (!selectedAccount || selectedAccount.status !== "CONNECTED" || !selectedTemplate) {
      openComposer(cat);
      return;
    }

    setSendFeedback(null);
    setConfirmSendChecked(false);
    try {
      const res = await api.post("/self-hosted-whatsapp/eligible-recipients", {
        categoryId: cat.id,
        minLeadScore,
        websiteStatus
      });
      setPendingSend({
        category: cat,
        eligibleCount: res.data.eligibleCount ?? 0,
        totalInCategory: res.data.breakdown?.totalInCategory ?? cat.totalBusinesses,
        withoutOptIn: res.data.breakdown?.withoutOptIn ?? 0
      });
    } catch {
      openComposer(cat);
    }
  }

  async function handleConfirmCategorySend() {
    if (!pendingSend) return;
    const selectedTemplate = templates.find((t) => t.id === selectedTemplateId);
    if (!selectedTemplate) return;

    setSendingCategory(true);
    setSendFeedback(null);
    try {
      const res = await api.post("/self-hosted-whatsapp/send-category", {
        accountId: selectedAccountId,
        categoryId: pendingSend.category.id,
        templateId: selectedTemplate.id,
        text: selectedTemplate.body,
        mediaAssetId: selectedTemplate.mediaAssetId ?? undefined,
        minLeadScore,
        websiteStatus,
        confirmed: true
      });
      setSendFeedback(
        `Queued ${res.data.queuedCount} message(s) for ${pendingSend.category.name} (${res.data.skippedCount ?? 0} skipped).`
      );
      setPendingSend(null);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to queue category campaign";
      setSendFeedback(msg);
    } finally {
      setSendingCategory(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Business Categories
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Normalized commercial categories discovered across all geographic searches.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <SlidersHorizontal className="h-4 w-4 text-sky-500" />
            Common Campaign Settings
          </CardTitle>
          <CardDescription>
            Shared WhatsApp campaign filters applied across every business category.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="categories-wa-account"
                className="text-xs font-medium text-slate-600"
              >
                WhatsApp Account
              </label>
              <select
                id="categories-wa-account"
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="flex h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="">Select WhatsApp Account...</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id} disabled={a.status !== "CONNECTED"}>
                    {a.label} ({a.status})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="categories-wa-template"
                className="text-xs font-medium text-slate-600"
              >
                Message Template
              </label>
              <select
                id="categories-wa-template"
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="flex h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="">Select Message Template...</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.language.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="categories-min-score"
                className="text-xs font-medium text-slate-600"
              >
                Minimum Lead Score
              </label>
              <Input
                id="categories-min-score"
                type="number"
                min={0}
                max={100}
                value={minLeadScore}
                onChange={(e) => setMinLeadScore(clampMinLeadScore(Number(e.target.value)))}
                className="h-9"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="categories-website-status"
                className="text-xs font-medium text-slate-600"
              >
                Website Status
              </label>
              <select
                id="categories-website-status"
                value={websiteStatus}
                onChange={(e) => setWebsiteStatus(e.target.value as WebsiteStatusFilter)}
                className="flex h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                {WEBSITE_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tags className="h-4 w-4 text-sky-500" />
            Category Breakdown
          </CardTitle>
          <CardDescription>
            Identifies which industries have the highest concentration of businesses without
            websites.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : categories.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-md text-sm text-slate-500">
              No categories discovered yet. Run a Lead Discovery search first.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500 uppercase">
                    <th className="py-2.5 pr-4">Category</th>
                    <th className="py-2.5 pr-4">Total Businesses</th>
                    <th className="py-2.5 pr-4">Without Website</th>
                    <th className="py-2.5 pr-4">Avg Lead Score</th>
                    <th className="py-2.5 pr-4">Avg Quality Score</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categories.map((cat) => (
                    <tr key={cat.id || cat.name} className="hover:bg-slate-50/80">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-slate-900">{cat.name}</div>
                        <div className="text-xs text-sky-700 mt-0.5">
                          {cat.eligibleRecipients ?? 0} eligible recipients
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">{cat.totalBusinesses}</td>
                      <td className="py-3 pr-4">
                        <Badge variant="default">{cat.withoutWebsite}</Badge>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">{cat.averageLeadScore} / 100</td>
                      <td className="py-3 pr-4 text-sky-700 font-medium">
                        {cat.averageDataQualityScore ?? 0} / 100
                      </td>
                      <td className="py-3 text-right">
                        <Button size="sm" onClick={() => handleSendMessage(cat)}>
                          <Send className="h-3.5 w-3.5" />
                          Send Message
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {sendFeedback && (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900">
          {sendFeedback}
        </div>
      )}

      {pendingSend && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Send Campaign — {pendingSend.category.name}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Using Common Campaign Settings (Account:{" "}
                {accounts.find((a) => a.id === selectedAccountId)?.label}, Template:{" "}
                {templates.find((t) => t.id === selectedTemplateId)?.name})
              </p>
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
              <div>
                <span className="font-semibold text-sky-700">{pendingSend.eligibleCount}</span>{" "}
                eligible opted-in client(s) of {pendingSend.totalInCategory} total in{" "}
                {pendingSend.category.name}.
              </div>
              {pendingSend.withoutOptIn > 0 && (
                <div className="text-amber-700">
                  {pendingSend.withoutOptIn} client(s) are excluded because they do not have
                  explicit WhatsApp opt-in yet.
                </div>
              )}
              <div className="text-slate-600 pt-1 border-t border-slate-200">
                Preview: {templates.find((t) => t.id === selectedTemplateId)?.body}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={confirmSendChecked}
                onChange={(e) => setConfirmSendChecked(e.target.checked)}
                className="rounded border-slate-300"
              />
              Confirm queuing {pendingSend.eligibleCount} opted-in client(s) in{" "}
              {pendingSend.category.name}
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openComposer(pendingSend.category)}
              >
                Open Composer &amp; Opt-In Manager
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingSend(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  sendingCategory || !confirmSendChecked || pendingSend.eligibleCount === 0
                }
                onClick={handleConfirmCategorySend}
              >
                <Send className="h-3.5 w-3.5" />
                {sendingCategory
                  ? "Queuing..."
                  : `Confirm & Send (${pendingSend.eligibleCount})`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
