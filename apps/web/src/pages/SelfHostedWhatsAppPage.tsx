import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import QRCode from "qrcode";
import { QrCode, Send, AlertTriangle, Smartphone, Unplug, Plus, Tags } from "lucide-react";
import { api, type BusinessRecord } from "@/lib/api";
import { ConsentManagementSection } from "@/components/ConsentManagementSection";
import { displayPhoneFormat } from "@/lib/phone";
import {
  loadCommonCampaignSettings,
  saveCommonCampaignSettings,
  type CommonCampaignSettings,
  type WebsiteStatusFilter
} from "@/lib/whatsapp-campaign-settings";
import type { MediaAssetRecord } from "@/pages/MediaLibraryPage";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface SelfHostedAccount {
  id: string;
  label: string;
  status: string;
  qrCodeText: string | null;
  deviceJid: string | null;
  displayName: string | null;
  lastError: string | null;
}

interface SelfHostedMessageLog {
  id: string;
  recipientAddress: string;
  body: string;
  status: string;
  error: string | null;
  createdAt: string;
  business: { id: string; name: string } | null;
}

interface EligibleRecipient {
  id: string;
  name: string;
  category: string;
  city: string | null;
  state: string | null;
  phone: string | null;
  leadScore: number;
  whatsappOptIn: boolean;
  eligible: boolean;
  ineligibleReason: string | null;
}

interface EligibilityBreakdown {
  totalInCategory: number;
  withValidPhone: number;
  withOptIn: number;
  withoutOptIn: number;
  suppressed: number;
  excludedByScore: number;
  excludedByWebsiteStatus: number;
  eligibleCount: number;
}

export function SelfHostedWhatsAppPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navState = location.state as {
    categoryId?: string;
    categoryName?: string;
    commonSettings?: CommonCampaignSettings;
  } | null;
  const activeCategoryId = searchParams.get("categoryId") || navState?.categoryId || "";

  const [experimentalEnabled, setExperimentalEnabled] = useState(false);
  const [accounts, setAccounts] = useState<SelfHostedAccount[]>([]);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [templates, setTemplates] = useState<
    Array<{ id: string; name: string; language: string; body: string; mediaAssetId: string | null }>
  >([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRecord[]>([]);
  const [messages, setMessages] = useState<SelfHostedMessageLog[]>([]);

  const [newLabel, setNewLabel] = useState("");
  const [selectedBusinessId, setSelectedBusinessId] = useState("");

  // Persisted Common Campaign Settings (non-secret UI filters shared across categories)
  const savedCommon = navState?.commonSettings ?? loadCommonCampaignSettings();

  const [selectedAccountId, setSelectedAccountId] = useState(savedCommon.accountId);
  const [selectedTemplateId, setSelectedTemplateId] = useState(savedCommon.templateId);
  const [minLeadScore, setMinLeadScore] = useState<number>(savedCommon.minLeadScore);
  const [websiteStatus, setWebsiteStatus] = useState<WebsiteStatusFilter>(savedCommon.websiteStatus);

  const [mediaAssetId, setMediaAssetId] = useState("");
  const [text, setText] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Category-targeted campaign state
  const [selectedCategoryName, setSelectedCategoryName] = useState(navState?.categoryName || "");
  const [categoryRecipients, setCategoryRecipients] = useState<EligibleRecipient[]>([]);
  const [eligibleCount, setEligibleCount] = useState(0);
  const [breakdown, setBreakdown] = useState<EligibilityBreakdown | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [confirmedCampaign, setConfirmedCampaign] = useState(false);
  const [consentSource, setConsentSource] = useState("Inbound WhatsApp inquiry");
  const [recordingOptInId, setRecordingOptInId] = useState<string | null>(null);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [recipientSearch, setRecipientSearch] = useState("");

  useEffect(() => {
    saveCommonCampaignSettings({
      accountId: selectedAccountId,
      templateId: selectedTemplateId,
      minLeadScore,
      websiteStatus
    });
  }, [selectedAccountId, selectedTemplateId, minLeadScore, websiteStatus]);

  async function loadAll() {
    const [acctRes, bizRes, mediaRes, msgRes, tplRes] = await Promise.all([
      api.get("/self-hosted-whatsapp/accounts"),
      api.get("/businesses", {
        params: { limit: 50, ...(activeCategoryId ? { categoryId: activeCategoryId } : {}) }
      }),
      api.get("/media"),
      api.get("/self-hosted-whatsapp/messages"),
      api.get("/templates")
    ]);
    setExperimentalEnabled(Boolean(acctRes.data.experimentalEnabled));
    const list: SelfHostedAccount[] = acctRes.data.accounts ?? [];
    setAccounts(list);
    const connectedDefault = list.find((a) => a.status === "CONNECTED");
    if (connectedDefault && !selectedAccountId) {
      setSelectedAccountId(connectedDefault.id);
    }
    setBusinesses(bizRes.data.items ?? []);
    setMediaAssets(mediaRes.data.assets ?? []);
    setMessages(msgRes.data.messages ?? []);
    const loadedTemplates = tplRes.data.templates ?? [];
    setTemplates(loadedTemplates);
    if (selectedTemplateId && !text) {
      const match = loadedTemplates.find((t: { id: string }) => t.id === selectedTemplateId);
      if (match) {
        setText(match.body);
        if (match.mediaAssetId) setMediaAssetId(match.mediaAssetId);
      }
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryId]);

  async function fetchCategoryEligibility() {
    if (!activeCategoryId) {
      setCategoryRecipients([]);
      setEligibleCount(0);
      setBreakdown(null);
      setCategoryError(null);
      return;
    }

    try {
      const res = await api.post("/self-hosted-whatsapp/eligible-recipients", {
        categoryId: activeCategoryId,
        minLeadScore,
        websiteStatus
      });
      setSelectedCategoryName(res.data.category?.name || navState?.categoryName || "");
      setCategoryRecipients(res.data.recipients ?? []);
      const count = res.data.eligibleCount ?? 0;
      setEligibleCount(count);
      setBreakdown(res.data.breakdown ?? null);
      if (count === 0) setShowBreakdown(true);
      setCategoryError(null);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Could not load category recipients";
      setCategoryError(msg);
      setCategoryRecipients([]);
      setEligibleCount(0);
      setBreakdown(null);
    }
  }

  useEffect(() => {
    void fetchCategoryEligibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryId, minLeadScore, websiteStatus, navState?.categoryName]);

  async function handleRecordOptIn(businessId: string) {
    if (!consentSource.trim() || consentSource.trim().length < 3) {
      setCategoryError("Please enter a valid consent source (at least 3 characters).");
      return;
    }
    setRecordingOptInId(businessId);
    setCategoryError(null);
    try {
      await api.post(`/businesses/${businessId}/whatsapp-opt-in`, {
        optedIn: true,
        consentSource: consentSource.trim()
      });
      await fetchCategoryEligibility();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Could not record WhatsApp opt-in";
      setCategoryError(msg);
    } finally {
      setRecordingOptInId(null);
    }
  }

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await api.post("/self-hosted-whatsapp/accounts", { label: newLabel.trim() });
    setNewLabel("");
    await loadAll();
  }

  async function handleConnect(id: string) {
    setFeedback(null);
    setSelectedAccountId(id);
    try {
      await api.post(`/self-hosted-whatsapp/accounts/${id}/connect`);
      await loadAll();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to initiate connection";
      setFeedback(msg);
    }
  }

  async function handleDisconnect(id: string) {
    await api.post(`/self-hosted-whatsapp/accounts/${id}/disconnect`);
    await loadAll();
  }

  async function handleSendCategoryCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!activeCategoryId || !selectedAccountId || !text.trim() || !confirmedCampaign) return;
    setFeedback(null);
    try {
      const res = await api.post("/self-hosted-whatsapp/send-category", {
        accountId: selectedAccountId,
        categoryId: activeCategoryId,
        templateId: selectedTemplateId || undefined,
        text: text.trim(),
        mediaAssetId: mediaAssetId || undefined,
        minLeadScore,
        websiteStatus,
        confirmed: true
      });
      setFeedback(
        `Queued ${res.data.queuedCount} eligible message(s) for ${res.data.categoryName} (${res.data.skippedCount} skipped for opt-in/suppression/duplicate).`
      );
      setConfirmedCampaign(false);
      await loadAll();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to queue category campaign";
      setFeedback(msg);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAccountId || !selectedBusinessId || !text.trim()) return;
    setFeedback(null);
    const asset = mediaAssets.find((m) => m.id === mediaAssetId);
    const sendType =
      asset?.type === "VIDEO"
        ? "video"
        : asset?.type === "DOCUMENT"
          ? "document"
          : asset
            ? "image"
            : "text";

    try {
      const res = await api.post("/self-hosted-whatsapp/send", {
        accountId: selectedAccountId,
        businessId: selectedBusinessId,
        type: sendType,
        text: text.trim(),
        mediaAssetId: mediaAssetId || undefined
      });
      setFeedback(
        res.data.duplicatePrevented
          ? "Duplicate send prevented (idempotencyKey matched)."
          : "Queued sequentially for sending."
      );
      setText("");
      await loadAll();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Failed to queue message";
      setFeedback(msg);
    }
  }

  const activeAccount = accounts.find((a) => a.id === selectedAccountId);

  useEffect(() => {
    if (activeAccount?.status === "QR_PENDING" && activeAccount.qrCodeText) {
      QRCode.toDataURL(activeAccount.qrCodeText, { width: 220, margin: 1 })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(null));
    } else {
      setQrDataUrl(null);
    }
  }, [activeAccount?.status, activeAccount?.qrCodeText]);

  useEffect(() => {
    if (activeAccount?.status !== "QR_PENDING") return;
    const timer = setInterval(() => {
      loadAll().catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAccount?.status]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          WhatsApp Messaging (Experimental Self-Hosted)
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Isolated linked-device adapter with per-account sequential BullMQ queue, idempotency
          keys, and kill switch.
        </p>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
        <div>
          <p className="font-semibold">
            Experimental Protocol Notice · Self-Hosted Adapter:{" "}
            {experimentalEnabled ? "ENABLED" : "DISABLED (Kill Switch Active)"}
          </p>
          <p className="mt-0.5 text-amber-800">
            Unofficial linked-device protocols may violate WhatsApp Terms of Service and risk account
            restrictions. Use Meta WhatsApp Cloud API in production. Unsolicited bulk messaging is
            disabled; explicit recipient opt-in is required.
          </p>
        </div>
      </div>

      {/* Account & QR Pairing */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-sky-500" />
            Linked Accounts
          </CardTitle>
          <CardDescription>Server-side AES-256-GCM encrypted session isolation</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleCreateAccount} className="flex gap-2">
            <Input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Account label (e.g., Sales Test Phone)"
            />
            <Button type="submit" variant="outline">
              <Plus className="h-4 w-4" />
              Add Account
            </Button>
          </form>

          {accounts.length > 0 && (
            <div className="space-y-2">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="p-3 rounded-md border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-medium text-sm text-slate-900">{acc.label}</div>
                    <div className="text-xs text-slate-500">
                      Status: <Badge variant="secondary">{acc.status}</Badge>
                      {acc.lastError && <span className="ml-2 text-rose-600">{acc.lastError}</span>}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => handleConnect(acc.id)}>
                      <QrCode className="h-3.5 w-3.5" />
                      Connect / QR
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleDisconnect(acc.id)}>
                      <Unplug className="h-3.5 w-3.5" />
                      Disconnect
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {feedback && (
            <div className="p-3 rounded-md border border-sky-200 bg-sky-50 text-xs text-sky-800 font-medium">
              {feedback}
            </div>
          )}

          {activeAccount?.status === "QR_PENDING" && activeAccount.qrCodeText && (
            <div className="p-4 rounded-md border border-sky-200 bg-sky-50 text-xs space-y-2 flex flex-col items-start">
              <div className="font-semibold text-sky-900">
                Scan QR Code in WhatsApp (Linked Devices)
              </div>
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt="WhatsApp Link QR Code"
                  className="rounded border border-sky-200 bg-white p-2"
                />
              )}
              <p className="text-sky-700">Waiting for scan... Status updates automatically.</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Common Campaign Settings (shared across all categories) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Common Campaign Settings</CardTitle>
          <CardDescription>
            Shared across every business category — configure once and send category by category.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Select WhatsApp Account
              </label>
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm bg-white"
              >
                <option value="">Select connected account...</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id} disabled={a.status !== "CONNECTED"}>
                    {a.label} ({a.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Select Message Template
              </label>
              <select
                value={selectedTemplateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedTemplateId(id);
                  const found = templates.find((t) => t.id === id);
                  if (found) {
                    setText(found.body);
                    if (found.mediaAssetId) setMediaAssetId(found.mediaAssetId);
                  }
                }}
                className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm bg-white"
              >
                <option value="">Select message template...</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.language.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Minimum Lead Score (0–100)
              </label>
              <Input
                type="number"
                min={0}
                max={100}
                value={minLeadScore}
                onChange={(e) =>
                  setMinLeadScore(Math.min(100, Math.max(0, Number(e.target.value) || 0)))
                }
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Select Website Status
              </label>
              <select
                value={websiteStatus}
                onChange={(e) =>
                  setWebsiteStatus(
                    e.target.value as
                      | "all"
                      | "no_website"
                      | "has_website"
                      | "needs_improvement"
                      | "unknown"
                  )
                }
                className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm bg-white"
              >
                <option value="all">All Businesses</option>
                <option value="no_website">No Website</option>
                <option value="has_website">Website Available</option>
                <option value="needs_improvement">Website Needs Improvement</option>
                <option value="unknown">Website Status Unknown</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Composer + Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Send className="h-4 w-4 text-sky-500" />
              {activeCategoryId
                ? `Category Campaign Composer${selectedCategoryName ? ` — ${selectedCategoryName}` : ""}`
                : "Sequential Message Composer"}
            </CardTitle>
            {activeCategoryId && (
              <CardDescription className="flex items-center justify-between pt-1">
                <span className="inline-flex items-center gap-1.5 text-sky-700 font-medium">
                  <Tags className="h-3.5 w-3.5" />
                  Selected Category: {selectedCategoryName || activeCategoryId} ·{" "}
                  {categoryRecipients.length} matching · {eligibleCount} eligible (opted-in &amp;
                  valid phone)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchParams({});
                    setSelectedCategoryName("");
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800 underline"
                >
                  Clear category
                </button>
              </CardDescription>
            )}
          </CardHeader>
          <CardContent>
            {categoryError && (
              <div className="mb-3 p-2.5 rounded-md border border-rose-200 bg-rose-50 text-xs text-rose-700">
                {categoryError}
              </div>
            )}

            {activeCategoryId && (!selectedAccountId || activeAccount?.status !== "CONNECTED") && (
              <div className="mb-3 p-2.5 rounded-md border border-amber-200 bg-amber-50 text-xs text-amber-800">
                {selectedAccountId
                  ? `Selected WhatsApp account (${activeAccount?.label ?? selectedAccountId}) is ${activeAccount?.status ?? "DISCONNECTED"}. Connect an account before queuing.`
                  : "No connected WhatsApp account selected. Select a CONNECTED account in Common Campaign Settings."}
              </div>
            )}

            {activeCategoryId && breakdown && (
              <div className="mb-4 rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-800">
                    <span className="font-semibold text-sky-700">{breakdown.eligibleCount}</span>{" "}
                    eligible of {breakdown.totalInCategory} in{" "}
                    {selectedCategoryName || "category"}
                    {breakdown.withoutOptIn > 0 && (
                      <span className="text-slate-500">
                        {" "}
                        · {breakdown.withoutOptIn} missing opt-in
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowBreakdown((v) => !v)}
                    className="text-xs font-medium text-sky-700 hover:text-sky-900 underline"
                  >
                    {showBreakdown ? "Hide Details" : "Eligibility Details & Opt-In"}
                  </button>
                </div>

                {showBreakdown && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-slate-500">Total in Category</div>
                        <div className="font-semibold text-slate-900">
                          {breakdown.totalInCategory}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-slate-500">Valid Phone</div>
                        <div className="font-semibold text-slate-900">
                          {breakdown.withValidPhone}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-slate-500">Opted-In / Without</div>
                        <div className="font-semibold text-slate-900">
                          {breakdown.withOptIn} / {breakdown.withoutOptIn}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-slate-500">Suppressed</div>
                        <div className="font-semibold text-rose-700">{breakdown.suppressed}</div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-slate-500">Excluded by Score</div>
                        <div className="font-semibold text-slate-900">
                          {breakdown.excludedByScore}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                        <div className="text-slate-500">Excluded by Website</div>
                        <div className="font-semibold text-slate-900">
                          {breakdown.excludedByWebsiteStatus}
                        </div>
                      </div>
                      <div className="col-span-2 rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5">
                        <div className="text-sky-700">Final Eligible Recipients</div>
                        <div className="font-semibold text-sky-900">{breakdown.eligibleCount}</div>
                      </div>
                    </div>

                    {breakdown.withoutOptIn > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200">
                        <label
                          htmlFor="wa-consent-source"
                          className="text-xs font-medium text-slate-600"
                        >
                          Consent Source (for explicit opt-in):
                        </label>
                        <input
                          id="wa-consent-source"
                          type="text"
                          value={consentSource}
                          onChange={(e) => setConsentSource(e.target.value)}
                          placeholder="e.g., Inbound WhatsApp inquiry, Website form"
                          className="h-7 flex-1 min-w-[200px] rounded border border-slate-200 bg-white px-2 text-xs text-slate-900"
                        />
                      </div>
                    )}

                    {categoryRecipients.length > 0 && (
                      <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 rounded border border-slate-200 bg-white">
                        {categoryRecipients.slice(0, 50).map((r) => (
                          <div
                            key={r.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">
                                {r.name}{" "}
                                <span className="font-normal text-slate-500">
                                  ({displayPhoneFormat(r.phone)} · Score {r.leadScore})
                                </span>
                              </div>
                              <div
                                className={
                                  r.eligible ? "text-emerald-700 font-medium" : "text-slate-500"
                                }
                              >
                                {r.eligible ? "Eligible (Opted-in & Valid)" : r.ineligibleReason}
                              </div>
                            </div>
                            {!r.eligible &&
                              r.ineligibleReason === "Missing explicit WhatsApp opt-in" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={recordingOptInId === r.id}
                                  onClick={() => handleRecordOptIn(r.id)}
                                  className="h-7 px-2 text-xs shrink-0"
                                >
                                  {recordingOptInId === r.id ? "Saving..." : "Record Opt-In"}
                                </Button>
                              )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <form
              onSubmit={activeCategoryId ? handleSendCategoryCampaign : handleSend}
              className="space-y-3"
            >
              {!activeCategoryId && (
                <div className="space-y-2">
                  <Input
                    value={recipientSearch}
                    onChange={(e) => setRecipientSearch(e.target.value)}
                    placeholder="Filter businesses by name or phone..."
                    className="h-9"
                  />
                  <select
                    value={selectedBusinessId}
                    onChange={(e) => setSelectedBusinessId(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
                  >
                    <option value="">Select Recipient Business...</option>
                    {businesses
                      .filter((b) => {
                        const q = recipientSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          b.name.toLowerCase().includes(q) ||
                          (b.phone ?? "").toLowerCase().includes(q)
                        );
                      })
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({displayPhoneFormat(b.phone)})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <select
                value={mediaAssetId}
                onChange={(e) => setMediaAssetId(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
              >
                <option value="">Text Only (No Attachment)</option>
                {mediaAssets.map((m) => (
                  <option key={m.id} value={m.id}>
                    [{m.type}] {m.title}
                  </option>
                ))}
              </select>

              <textarea
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write message or media caption (supports {{name}}, {{category}}, {{city}}, {{state}})..."
                className="w-full rounded-md border border-slate-200 p-3 text-sm"
              />

              {feedback && <p className="text-xs text-sky-700 font-medium">{feedback}</p>}

              {activeCategoryId ? (
                <Button
                  type="submit"
                  disabled={
                    !selectedAccountId ||
                    activeAccount?.status !== "CONNECTED" ||
                    !text.trim() ||
                    eligibleCount === 0
                  }
                >
                  Send Campaign ({eligibleCount} Eligible)
                </Button>
              ) : (
                <Button
                  type="submit"
                  disabled={!selectedAccountId || !selectedBusinessId || !text.trim()}
                >
                  Queue Sequential Send
                </Button>
              )}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Message Preview</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="rounded-lg bg-[#efeae2] p-4 min-h-[200px] flex flex-col justify-end border border-slate-200">
              <div className="bg-[#d9fdd3] rounded-lg p-3 text-xs text-slate-900 shadow-sm ml-auto max-w-[92%]">
                {mediaAssetId && (
                  <div className="font-semibold text-sky-800 mb-1">
                    [Attachment: {mediaAssets.find((m) => m.id === mediaAssetId)?.title}]
                  </div>
                )}
                <p className="whitespace-pre-wrap">
                  {(text || "Your message preview...")
                    .replace(
                      /\{\{\s*(name|business_name)\s*\}\}/g,
                      categoryRecipients[0]?.name ?? "Sample Business"
                    )
                    .replace(
                      /\{\{\s*category\s*\}\}/g,
                      selectedCategoryName || "Hospital"
                    )
                    .replace(
                      /\{\{\s*city\s*\}\}/g,
                      categoryRecipients[0]?.city ?? "Hosur"
                    )
                    .replace(
                      /\{\{\s*state\s*\}\}/g,
                      categoryRecipients[0]?.state ?? "Tamil Nadu"
                    )}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <ConsentManagementSection onConsentUpdated={() => void fetchCategoryEligibility()} />

      {/* Delivery Logs */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Message Delivery Logs ({messages.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {messages.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-6">
              No self-hosted WhatsApp messages queued yet.
            </p>
          ) : (
            <div className="space-y-2 text-xs">
              {messages.map((m) => (
                <div key={m.id} className="p-3 rounded-md border border-slate-200 flex justify-between">
                  <div>
                    <span className="font-semibold">{m.business?.name ?? m.recipientAddress}</span>
                    <p className="text-slate-600 mt-0.5">{m.body}</p>
                    {m.error && <p className="text-rose-600 mt-0.5">{m.error}</p>}
                  </div>
                  <Badge variant={m.status === "SENT" ? "success" : "danger"}>{m.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
