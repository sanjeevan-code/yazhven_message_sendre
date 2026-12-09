import { useEffect, useState } from "react";
import { Send, AlertTriangle, Loader2, Pause, XCircle, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface CategoryItem {
  id: string;
  name: string;
}

interface TemplateItem {
  id: string;
  name: string;
  body: string;
  language?: string;
}

interface WhatsAppAccount {
  id: string;
  label: string;
  status: string;
}

interface CampaignItem {
  id: string;
  name: string;
  status: string;
  totalLeads?: number;
  sentCount?: number;
  deliveredCount?: number;
  failedCount?: number;
  skippedCount?: number;
}

export function SendMessagesPage() {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [eligibleCount, setEligibleCount] = useState<number | null>(null);
  const [eligibleBusinessIds, setEligibleBusinessIds] = useState<string[]>([]);
  const [breakdown, setBreakdown] = useState<{
    totalFound: number;
    noPhone: number;
    landline?: number;
    suppressed: number;
    optedOut: number;
    filteredByScoreOrWebsite: number;
  } | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [activeCampaign, setActiveCampaign] = useState<CampaignItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connectedAccount = accounts.find((a) => a.status === "CONNECTED");

  async function loadInitial() {
    try {
      const [catRes, tplRes, accRes, campRes] = await Promise.all([
        api.get("/categories").catch(() => ({ data: { categories: [] } })),
        api.get("/templates").catch(() => ({ data: { templates: [] } })),
        api.get("/self-hosted-whatsapp/accounts").catch(() => ({ data: { accounts: [] } })),
        api.get("/campaigns").catch(() => ({ data: { campaigns: [] } }))
      ]);
      const cats = catRes.data?.categories ?? catRes.data ?? [];
      if (Array.isArray(cats)) setCategories(cats);
      const tpls = tplRes.data?.templates ?? tplRes.data ?? [];
      if (Array.isArray(tpls)) setTemplates(tpls);
      const accs = accRes.data?.accounts ?? [];
      if (Array.isArray(accs)) setAccounts(accs);
      const camps: CampaignItem[] = campRes.data?.campaigns ?? [];
      if (Array.isArray(camps) && camps.length > 0) {
        const running = camps.find((c) => c.status === "RUNNING" || c.status === "PAUSED");
        if (running) setActiveCampaign(running);
      }
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    loadInitial();
  }, []);

  useEffect(() => {
    if (!selectedCategory) {
      setEligibleCount(null);
      setEligibleBusinessIds([]);
      setBreakdown(null);
      return;
    }
    let cancelled = false;
    setLoadingCount(true);
    api
      .post("/campaigns/preview-targets", {
        mode: "categories",
        categories: [selectedCategory]
      })
      .then((res) => {
        if (!cancelled) {
          const items = Array.isArray(res.data?.items) ? res.data.items : [];
          const eligibleIds = items.filter((i: { eligible?: boolean; id?: string }) => i.eligible && i.id).map((i: { id: string }) => i.id);
          const count = res.data?.eligibleCount ?? eligibleIds.length;
          setEligibleCount(typeof count === "number" ? count : 0);
          setEligibleBusinessIds(eligibleIds);
          setBreakdown(res.data?.breakdown ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEligibleCount(0);
          setEligibleBusinessIds([]);
          setBreakdown(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCount(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCategory]);

  useEffect(() => {
    if (!activeCampaign || !["RUNNING", "PAUSED"].includes(activeCampaign.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await api.get("/campaigns");
        const camps: CampaignItem[] = res.data?.campaigns ?? [];
        const found = camps.find((c) => c.id === activeCampaign.id);
        if (found) setActiveCampaign(found);
      } catch {
        // ignore transient poll error
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [activeCampaign]);

  async function handleSend() {
    if (!connectedAccount) {
      setError("Connect a WhatsApp account in Settings before sending.");
      return;
    }
    if (!selectedCategory || !selectedTemplateId || !consentConfirmed) {
      setError("Please select a category, a template, and confirm bulk consent.");
      return;
    }
    setError(null);
    setSending(true);
    try {
      const tpl = templates.find((t) => t.id === selectedTemplateId);
      const createRes = await api.post("/campaigns", {
        name: `${selectedCategory} - ${tpl?.name ?? "Campaign"} (${new Date().toLocaleDateString()})`,
        channel: "WHATSAPP",
        templateId: selectedTemplateId,
        templateBody: tpl?.body ?? "Hello {{business_name}}",
        businessIds: eligibleBusinessIds,
        consentConfirmed: true
      });
      const campaign: CampaignItem = createRes.data.campaign;
      await api.post(`/campaigns/${campaign.id}/approve-all`);
      await api.post(`/campaigns/${campaign.id}/launch`);
      setActiveCampaign({ ...campaign, status: "RUNNING" });
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to start campaign"
      );
    } finally {
      setSending(false);
    }
  }

  async function handleCampaignAction(action: "pause" | "resume" | "cancel") {
    if (!activeCampaign) return;
    try {
      await api.post(`/campaigns/${activeCampaign.id}/${action}`);
      setActiveCampaign((prev) =>
        prev
          ? {
              ...prev,
              status: action === "pause" ? "PAUSED" : action === "resume" ? "RUNNING" : "CANCELLED"
            }
          : null
      );
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          `Failed to ${action} campaign`
      );
    }
  }

  const queuedCount = Math.max(
    0,
    (activeCampaign?.totalLeads ?? 0) -
      (activeCampaign?.sentCount ?? 0) -
      (activeCampaign?.failedCount ?? 0) -
      (activeCampaign?.skippedCount ?? 0)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Send Messages</h1>
        <p className="text-sm text-slate-500">
          Choose a category and template, confirm consent, and send through the campaign queue.
        </p>
      </div>

      {!connectedAccount && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>WhatsApp is not connected. Connect your account before sending messages.</span>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => window.dispatchEvent(new CustomEvent("leadflow:open-whatsapp-modal"))}
          >
            Link WhatsApp
          </Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Configure &amp; Send</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                aria-label="Category"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700"
              >
                <option value="">Select a category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Template</label>
              <select
                aria-label="Template"
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700"
              >
                <option value="">Select a template...</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.language ? `(${t.language})` : ""}
                    {(t as { mediaAsset?: { fileExists?: boolean } | null }).mediaAsset?.fileExists === false
                      ? " [File missing]"
                      : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedCategory && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              {loadingCount ? (
                <span className="inline-flex items-center gap-2 text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Calculating eligible businesses...
                </span>
              ) : (
                <div className="space-y-1">
                  <span>
                    <strong>{eligibleCount ?? 0}</strong> businesses will receive this (valid phone, not suppressed, not opted out).
                  </span>
                  {eligibleCount === 0 && breakdown && (
                    <div className="text-xs text-slate-500">
                      {breakdown.totalFound} found, {breakdown.noPhone} have no phone, {breakdown.landline ?? 0} landline, {breakdown.suppressed} suppressed, {breakdown.optedOut} opted out, {breakdown.filteredByScoreOrWebsite} filtered by minimum score/website status.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => setConsentConfirmed(e.target.checked)}
              className="mt-1 rounded border-slate-300"
            />
            <span>
              I confirm these recipients have valid outreach consent (recorded with source{" "}
              <code className="text-xs bg-slate-100 px-1 rounded">BULK_UI_CONFIRMATION</code> and today&apos;s date).
            </span>
          </label>

          {(templates.find((t) => t.id === selectedTemplateId) as { mediaAsset?: { fileExists?: boolean } | null } | undefined)
            ?.mediaAsset?.fileExists === false && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              Re-upload this template&apos;s image
            </div>
          )}

          {error && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}

          <Button
            type="button"
            onClick={handleSend}
            disabled={
              sending ||
              !connectedAccount ||
              !selectedCategory ||
              !selectedTemplateId ||
              !consentConfirmed ||
              (templates.find((t) => t.id === selectedTemplateId) as { mediaAsset?: { fileExists?: boolean } | null } | undefined)
                ?.mediaAsset?.fileExists === false
            }
          >
            {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
            Send
          </Button>
        </CardContent>
      </Card>

      {activeCampaign && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">{activeCampaign.name}</CardTitle>
              <Badge>{activeCampaign.status}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
              <div className="rounded-md border border-slate-200 p-2.5">
                <div className="text-xs text-slate-500">Queued</div>
                <div className="text-lg font-semibold text-slate-900">{queuedCount}</div>
              </div>
              <div className="rounded-md border border-slate-200 p-2.5">
                <div className="text-xs text-slate-500">Sent</div>
                <div className="text-lg font-semibold text-sky-700">{activeCampaign.sentCount ?? 0}</div>
              </div>
              <div className="rounded-md border border-slate-200 p-2.5">
                <div className="text-xs text-slate-500">Delivered</div>
                <div className="text-lg font-semibold text-emerald-700">{activeCampaign.deliveredCount ?? 0}</div>
              </div>
              <div className="rounded-md border border-slate-200 p-2.5">
                <div className="text-xs text-slate-500">Failed</div>
                <div className="text-lg font-semibold text-rose-700">{activeCampaign.failedCount ?? 0}</div>
              </div>
              <div className="rounded-md border border-slate-200 p-2.5">
                <div className="text-xs text-slate-500">Skipped</div>
                <div className="text-lg font-semibold text-amber-700">{activeCampaign.skippedCount ?? 0}</div>
              </div>
            </div>

            {["RUNNING", "PAUSED"].includes(activeCampaign.status) && (
              <div className="flex gap-2">
                {activeCampaign.status === "RUNNING" ? (
                  <Button variant="outline" size="sm" onClick={() => handleCampaignAction("pause")}>
                    <Pause className="h-4 w-4 mr-1.5" /> Pause
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => handleCampaignAction("resume")}>
                    <CheckCircle2 className="h-4 w-4 mr-1.5" /> Resume
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => handleCampaignAction("cancel")}>
                  <XCircle className="h-4 w-4 mr-1.5" /> Cancel
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
