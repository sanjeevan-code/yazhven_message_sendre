import { useEffect, useState } from "react";
import {
  Send,
  CheckCheck,
  Pause,
  Play,
  XCircle,
  Plus,
  Rocket,
  MessageSquare
} from "lucide-react";
import { api } from "@/lib/api";
import type { MediaAssetRecord } from "@/pages/MediaLibraryPage";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

interface CampaignSummary {
  totalCampaigns: number;
  totalRecipients: number;
  messagesSent: number;
  deliveredMessages: number;
  readMessages: number;
  failedMessages: number;
  repliesReceived: number;
  interestedLeads: number;
  optOuts: number;
}

interface CampaignRecord {
  id: string;
  name: string;
  channel: "WHATSAPP" | "EMAIL";
  status: string;
  totalLeads: number;
  approvedLeads: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  replyCount: number;
  failedCount: number;
  createdAt: string;
}

interface TargetPreviewItem {
  id: string;
  name: string;
  category: string;
  city: string | null;
  phone: string | null;
  eligible: boolean;
  ineligibleReason: string | null;
}

interface ReplyRecord {
  id: string;
  replyText: string;
  replyIntent: string;
  repliedAt: string;
  business: { id: string; name: string; phone: string | null; category: string };
  campaign: { id: string; name: string };
}

export function CampaignsPage() {
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<CampaignSummary | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [replies, setReplies] = useState<ReplyRecord[]>([]);
  const [templates, setTemplates] = useState<
    Array<{ id: string; name: string; body: string; mediaAssetId: string | null }>
  >([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRecord[]>([]);

  // 7-Step Wizard state
  const [showWizard, setShowWizard] = useState(false);
  const [step, setStep] = useState(1);
  const [campaignName, setCampaignName] = useState("");
  const [targetMode, setTargetMode] = useState<"all" | "without_website">("without_website");
  const [targets, setTargets] = useState<TargetPreviewItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [templateBody, setTemplateBody] = useState(
    "Hello {{business_name}}, we noticed your {{category}} business in {{city}} does not have a website yet."
  );
  const [mediaAssetId, setMediaAssetId] = useState("");
  const [creating, setCreating] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [sumRes, campRes, repRes, tplRes, mediaRes] = await Promise.all([
        api.get("/campaigns/analytics/summary"),
        api.get("/campaigns"),
        api.get("/whatsapp/replies"),
        api.get("/templates"),
        api.get("/media")
      ]);
      setSummary(sumRes.data);
      setCampaigns(campRes.data.campaigns ?? []);
      setReplies(repRes.data.replies ?? []);
      setTemplates(tplRes.data.templates ?? []);
      setMediaAssets(mediaRes.data.assets ?? []);
    } catch {
      setCampaigns([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function loadTargetPreview(mode: "all" | "without_website") {
    const res = await api.post("/campaigns/preview-targets", { mode });
    const items: TargetPreviewItem[] = res.data.items ?? [];
    setTargets(items);
    setSelectedIds(items.filter((i) => i.eligible).map((i) => i.id));
  }

  async function handleCreateAndApprove() {
    if (!campaignName.trim() || selectedIds.length === 0) return;
    setCreating(true);
    try {
      const res = await api.post("/campaigns", {
        name: campaignName.trim(),
        channel: "WHATSAPP",
        templateBody,
        mediaAssetId: mediaAssetId || null,
        businessIds: selectedIds
      });
      await api.post(`/campaigns/${res.data.campaign.id}/approve-all`);
      setShowWizard(false);
      setStep(1);
      setCampaignName("");
      await loadAll();
    } finally {
      setCreating(false);
    }
  }

  async function handleAction(id: string, action: "approve-all" | "launch" | "pause" | "resume" | "cancel") {
    await api.post(`/campaigns/${id}/${action}`);
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            WhatsApp Media Campaigns
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Compliance-enforced campaigns with human approval, delivery tracking, and reply
            intelligence.
          </p>
        </div>
        <Button
          onClick={() => {
            setShowWizard((prev) => !prev);
            if (!showWizard) loadTargetPreview(targetMode);
          }}
        >
          <Plus className="h-4 w-4" />
          New Campaign
        </Button>
      </div>

      {/* Campaign Dashboard KPIs */}
      {summary && (
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5 text-center">
          {[
            { label: "Campaigns", value: summary.totalCampaigns },
            { label: "Recipients", value: summary.totalRecipients },
            { label: "Sent", value: summary.messagesSent },
            { label: "Delivered", value: summary.deliveredMessages },
            { label: "Read", value: summary.readMessages },
            { label: "Failed", value: summary.failedMessages },
            { label: "Replies", value: summary.repliesReceived },
            { label: "Interested", value: summary.interestedLeads },
            { label: "Opt-outs", value: summary.optOuts }
          ].map((kpi) => (
            <div key={kpi.label} className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">{kpi.label}</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">{kpi.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* 7-Step Campaign Wizard */}
      {showWizard && (
        <Card className="border-sky-200">
          <CardHeader>
            <CardTitle className="text-base">Campaign Creation Wizard — Step {step} of 7</CardTitle>
            <CardDescription>
              Name → Targets → Template → Media → Preview → Compliance → Approve &amp; Save
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {step === 1 && (
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-700">Step 1: Campaign Name</label>
                <Input
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g., Hosur Clinics Website Promo"
                />
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3">
                <label className="text-xs font-medium text-slate-700">Step 2: Target Leads</label>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={targetMode === "without_website" ? "default" : "outline"}
                    onClick={() => {
                      setTargetMode("without_website");
                      loadTargetPreview("without_website");
                    }}
                  >
                    Without Website
                  </Button>
                  <Button
                    size="sm"
                    variant={targetMode === "all" ? "default" : "outline"}
                    onClick={() => {
                      setTargetMode("all");
                      loadTargetPreview("all");
                    }}
                  >
                    All Businesses
                  </Button>
                </div>
                <p className="text-xs text-slate-500">
                  Found {targets.length} businesses ({targets.filter((t) => t.eligible).length}{" "}
                  eligible with phone &amp; WhatsApp opt-in). Selected: {selectedIds.length}.
                </p>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3">
                <label className="text-xs font-medium text-slate-700">
                  Step 3: Choose or Edit Template
                </label>
                {templates.length > 0 && (
                  <select
                    onChange={(e) => {
                      const found = templates.find((t) => t.id === e.target.value);
                      if (found) {
                        setTemplateBody(found.body);
                        if (found.mediaAssetId) setMediaAssetId(found.mediaAssetId);
                      }
                    }}
                    className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
                  >
                    <option value="">Select saved template...</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
                <textarea
                  rows={4}
                  value={templateBody}
                  onChange={(e) => setTemplateBody(e.target.value)}
                  className="w-full rounded-md border border-slate-200 p-3 text-sm"
                />
              </div>
            )}

            {step === 4 && (
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-700">Step 4: Attach Media</label>
                <select
                  value={mediaAssetId}
                  onChange={(e) => setMediaAssetId(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
                >
                  <option value="">No Media Attachment</option>
                  {mediaAssets.map((m) => (
                    <option key={m.id} value={m.id}>
                      [{m.type}] {m.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {step === 5 && (
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-700">
                  Step 5: Personalized Message Preview
                </label>
                <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-sm text-slate-700">
                  {templateBody.replace(/\{\{business_name\}\}/g, targets[0]?.name ?? "Sample Business")}
                </div>
              </div>
            )}

            {step === 6 && (
              <div className="space-y-2 text-xs text-slate-600">
                <div className="font-semibold text-slate-800">
                  Step 6: Compliance &amp; Eligibility Check
                </div>
                <p>
                  • Only recipients with verified phone numbers, explicit WhatsApp opt-in, and not
                  on the Suppression list will be delivered by the BullMQ worker.
                </p>
                <p>• Selected recipients: {selectedIds.length}</p>
              </div>
            )}

            {step === 7 && (
              <div className="space-y-2 text-sm text-slate-700">
                <p>
                  <strong>Step 7:</strong> Ready to create and approve{" "}
                  <strong>{campaignName}</strong> for {selectedIds.length} recipient(s).
                </p>
              </div>
            )}

            <div className="flex justify-between pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                disabled={step === 1}
                onClick={() => setStep((s) => Math.max(1, s - 1))}
              >
                Back
              </Button>
              {step < 7 ? (
                <Button size="sm" onClick={() => setStep((s) => Math.min(7, s + 1))}>
                  Next Step
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={creating || !campaignName.trim() || selectedIds.length === 0}
                  onClick={handleCreateAndApprove}
                >
                  {creating ? "Creating..." : "Approve & Create Campaign"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Campaigns Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Send className="h-4 w-4 text-sky-500" />
            Outreach Campaigns
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-20 w-full" />
          ) : campaigns.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-slate-200 rounded-md text-sm text-slate-500">
              No campaigns created yet. Click "New Campaign" above to launch one.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500 uppercase">
                    <th className="py-2.5 pr-4">Campaign</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Approved / Total</th>
                    <th className="py-2.5 pr-4">Sent / Deliv / Read</th>
                    <th className="py-2.5 pr-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {campaigns.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/80">
                      <td className="py-3 pr-4 font-medium text-slate-900">{c.name}</td>
                      <td className="py-3 pr-4">
                        <Badge variant="secondary">{c.status}</Badge>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        {c.approvedLeads} / {c.totalLeads}
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        {c.sentCount} / {c.deliveredCount} / {c.readCount}
                      </td>
                      <td className="py-3 pr-4 flex flex-wrap gap-1.5">
                        {c.approvedLeads < c.totalLeads && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleAction(c.id, "approve-all")}
                          >
                            <CheckCheck className="h-3.5 w-3.5" />
                            Approve
                          </Button>
                        )}
                        {c.status === "DRAFT" && c.approvedLeads > 0 && (
                          <Button size="sm" onClick={() => handleAction(c.id, "launch")}>
                            <Rocket className="h-3.5 w-3.5" />
                            Launch
                          </Button>
                        )}
                        {c.status === "SENDING" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleAction(c.id, "pause")}
                          >
                            <Pause className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {c.status === "PAUSED" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleAction(c.id, "resume")}
                          >
                            <Play className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {!["COMPLETED", "CANCELLED"].includes(c.status) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleAction(c.id, "cancel")}
                          >
                            <XCircle className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Incoming Replies */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-sky-500" />
            Incoming WhatsApp Replies ({replies.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {replies.length === 0 ? (
            <div className="py-6 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
              No incoming replies received yet.
            </div>
          ) : (
            <div className="space-y-2">
              {replies.map((r) => (
                <div key={r.id} className="p-3 rounded-md border border-slate-200 bg-slate-50/50 text-xs">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-slate-900">
                      {r.business.name} ({r.campaign.name})
                    </span>
                    <Badge variant={r.replyIntent === "OPT_OUT" ? "danger" : "default"}>
                      {r.replyIntent}
                    </Badge>
                  </div>
                  <p className="text-slate-700">{r.replyText}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
