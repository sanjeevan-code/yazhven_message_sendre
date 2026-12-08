import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  Sparkles,
  Copy,
  RefreshCw,
  CheckCircle2,
  Paperclip,
  AlertCircle
} from "lucide-react";
import { api, type BusinessRecord } from "@/lib/api";
import {
  CrmWorkflowSection,
  type CrmBusinessDetail,
  type TeamMemberOption
} from "@/components/CrmWorkflowSection";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

interface LeadAnalysisResult {
  business_summary: string;
  potential_website_requirement: string;
  possible_digital_services: string[];
  lead_quality_explanation: string;
  suggested_approach: string;
  confidence_score: number;
  known_facts: string[];
  assumptions: string[];
}

interface RecommendedDemo {
  id: string;
  title: string;
  type: string;
  url: string;
  description: string | null;
  reason: string;
}

export function BusinessDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [business, setBusiness] = useState<(BusinessRecord & CrmBusinessDetail) | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMemberOption[]>([]);
  const [error, setError] = useState<string | null>(null);

  // AI Lead Analysis state
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<LeadAnalysisResult | null>(null);
  const [qualifying, setQualifying] = useState(false);
  const [qualification, setQualification] = useState<{
    buyingIntentScore: number;
    conversionProbability: number;
    priorityTier: string;
    recommendedNextAction: string;
    recommendedFollowUpDays: number;
    suggestedChannel: string;
    provider: string;
  } | null>(null);

  // AI Outreach state
  const [language, setLanguage] = useState<"English" | "Tamil">("English");
  const [tone, setTone] = useState<"professional" | "friendly" | "concise">("professional");
  const [channel, setChannel] = useState<"whatsapp" | "email">("whatsapp");
  const [generatingOutreach, setGeneratingOutreach] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [humanApproved, setHumanApproved] = useState(false);
  const [copied, setCopied] = useState(false);

  // Demo Recommendations state
  const [loadingDemos, setLoadingDemos] = useState(false);

  // Website Audit state
  const [runningAudit, setRunningAudit] = useState(false);
  const [websiteAudit, setWebsiteAudit] = useState<{
    id: string;
    url: string;
    status: string;
    overallScore: number;
    seoScore: number;
    performanceScore: number;
    mobileScore: number;
    accessibilityScore: number;
    conversionScore: number;
    aiSummary?: string | null;
    aiOpportunityTier?: string | null;
    proposalDraft?: string | null;
    createdAt: string;
    issues?: Array<{
      id: string;
      category: string;
      severity: string;
      title: string;
      description: string;
      evidence?: string | null;
      recommendedFix: string;
    }>;
  } | null>(null);
  const [auditHistory, setAuditHistory] = useState<Array<{
    id: string;
    status: string;
    overallScore: number;
    createdAt: string;
  }>>([]);
  const [showProposalDraft, setShowProposalDraft] = useState(false);

  // Smart Lead Enrichment state
  const [enriching, setEnriching] = useState(false);
  const [enrichmentJob, setEnrichmentJob] = useState<{
    id: string;
    status: string;
    missingFields: string[];
    sourcesChecked: string[];
    createdAt: string;
  } | null>(null);
  const [enrichmentSuggestions, setEnrichmentSuggestions] = useState<Array<{
    id: string;
    fieldName: string;
    currentValue?: string | null;
    suggestedValue: string;
    confidence: number;
    sourceName: string;
    sourceUrl?: string | null;
    status: string;
  }>>([]);
  const [demos, setDemos] = useState<RecommendedDemo[]>([]);
  const [attachedDemoId, setAttachedDemoId] = useState<string | null>(null);

  // Deterministic Website Intelligence & Buying Signals
  const [checkingSignals, setCheckingSignals] = useState(false);
  const [websiteIntel, setWebsiteIntel] = useState<{
    reachable: boolean;
    technologies: string[];
    seoGaps: string[];
    signals: Array<{ type: string; severity: string; evidence: string }>;
  } | null>(null);

  async function handleCheckSignals() {
    if (!business) return;
    setCheckingSignals(true);
    try {
      const res = await api.post("/intelligence/website", { businessId: business.id });
      setWebsiteIntel(res.data);
    } catch {
      setWebsiteIntel(null);
    } finally {
      setCheckingSignals(false);
    }
  }

  function reloadBusiness() {
    if (!id) return;
    api
      .get(`/businesses/${id}`)
      .then((res) => {
        setBusiness(res.data.business ?? null);
        setTeamMembers(res.data.teamMembers ?? []);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load business");
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    reloadBusiness();
    api
      .get(`/website-audits/${id}`)
      .then((res) => setWebsiteAudit(res.data.audit ?? null))
      .catch(() => {});
    api
      .get(`/website-audits/${id}/history?limit=5`)
      .then((res) => setAuditHistory(res.data.audits ?? []))
      .catch(() => {});
    api
      .get(`/enrichment/${id}`)
      .then((res) => {
        setEnrichmentJob(res.data.job ?? null);
        setEnrichmentSuggestions(res.data.suggestions ?? []);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!id || !websiteAudit) return;
    if (websiteAudit.status !== "PENDING" && websiteAudit.status !== "PROCESSING" && websiteAudit.status !== "RUNNING") {
      return;
    }
    const timer = setInterval(() => {
      api
        .get(`/website-audits/${id}`)
        .then((res) => setWebsiteAudit(res.data.audit ?? null))
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [id, websiteAudit]);

  async function handleEnrichBusiness() {
    if (!business) return;
    setEnriching(true);
    setError(null);
    try {
      const res = await api.post(`/enrichment/${business.id}/run`);
      setEnrichmentJob(res.data.job ?? null);
      const listRes = await api.get(`/enrichment/${business.id}`);
      setEnrichmentSuggestions(listRes.data.suggestions ?? []);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "Enrichment failed");
      setError(msg);
    } finally {
      setEnriching(false);
    }
  }

  async function handleSuggestionDecision(suggestionId: string, action: "approve" | "reject") {
    if (!business) return;
    try {
      await api.post(`/enrichment/suggestions/${suggestionId}/${action}`);
      const listRes = await api.get(`/enrichment/${business.id}`);
      setEnrichmentSuggestions(listRes.data.suggestions ?? []);
      if (action === "approve") reloadBusiness();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update suggestion");
    }
  }

  async function handleRunWebsiteAudit() {
    if (!business) return;
    setRunningAudit(true);
    setError(null);
    try {
      const res = await api.post(`/website-audits/${business.id}/run`);
      setWebsiteAudit(res.data.audit ?? null);
      const histRes = await api.get(`/website-audits/${business.id}/history?limit=5`);
      setAuditHistory(histRes.data.audits ?? []);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "Website audit failed");
      setError(msg);
    } finally {
      setRunningAudit(false);
    }
  }

  async function handleAnalyze() {
    if (!business) return;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await api.post("/ai/analyze-lead", { businessId: business.id });
      setAnalysis(res.data.analysis);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "AI analysis failed");
      setError(msg);
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleQualifyOpportunity() {
    if (!business) return;
    setQualifying(true);
    setError(null);
    try {
      const res = await api.post("/ai/qualify-opportunity", { businessId: business.id });
      setQualification(res.data.qualification);
      if (res.data.analysis) setAnalysis(res.data.analysis);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "Opportunity qualification failed");
      setError(msg);
    } finally {
      setQualifying(false);
    }
  }

  async function handleGenerateOutreach() {
    if (!business) return;
    setGeneratingOutreach(true);
    setHumanApproved(false);
    setError(null);
    try {
      const res = await api.post("/ai/generate-outreach", {
        businessId: business.id,
        language,
        tone,
        channel
      });
      setSubject(res.data.outreach.subject ?? "");
      setMessage(res.data.outreach.message ?? "");
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "Outreach generation failed");
      setError(msg);
    } finally {
      setGeneratingOutreach(false);
    }
  }

  async function handleRecommendDemos() {
    if (!business) return;
    setLoadingDemos(true);
    setError(null);
    try {
      const res = await api.post("/ai/recommend-demos", { businessId: business.id });
      setDemos(res.data.recommendations ?? []);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "Demo recommendation failed");
      setError(msg);
    } finally {
      setLoadingDemos(false);
    }
  }

  function handleAttachDemo(demo: RecommendedDemo) {
    setAttachedDemoId(demo.id);
    setMessage((prev) =>
      prev.includes(demo.url) ? prev : `${prev}\n\nDemo reference (${demo.title}): ${demo.url}`.trim()
    );
  }

  async function handleCopy() {
    if (!message) return;
    await navigator.clipboard.writeText(message);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!business) {
    return (
      <div className="space-y-4">
        <Link to="/businesses" className="text-sm text-sky-600 hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="h-4 w-4" /> Back to Businesses
        </Link>
        <Card>
          <CardContent className="py-10 text-center text-sm text-slate-500">
            Business not found.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Link to="/businesses" className="text-xs text-sky-600 hover:underline inline-flex items-center gap-1 mb-2">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to All Businesses
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{business.name}</h1>
          <p className="text-sm text-slate-500 mt-1">
            {business.category} · {[business.city, business.state, business.country].filter(Boolean).join(", ") || "Location unavailable"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={business.hasWebsite ? "secondary" : "default"}>
            {business.hasWebsite ? "Has Website" : "No Website"}
          </Badge>
          <Badge variant="default">Lead Score: {business.leadScore}</Badge>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Deterministic Website Intelligence & Buying Signals */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Website Intelligence &amp; Buying Signals</CardTitle>
            <CardDescription>
              Deterministic checks (runs offline/without LLM) for website gaps and tech stack
            </CardDescription>
          </div>
          <Button variant="outline" onClick={handleCheckSignals} disabled={checkingSignals}>
            {checkingSignals ? "Scanning..." : "Scan Signals"}
          </Button>
        </CardHeader>
        {websiteIntel && (
          <CardContent className="space-y-3 border-t border-slate-100 pt-4 text-xs">
            <div className="flex flex-wrap gap-2">
              {websiteIntel.signals.map((sig) => (
                <Badge key={sig.type} variant={sig.severity === "high" ? "default" : "secondary"}>
                  {sig.type}: {sig.evidence}
                </Badge>
              ))}
            </div>
            {websiteIntel.seoGaps.length > 0 && (
              <p className="text-slate-600">
                <strong>SEO Gaps:</strong> {websiteIntel.seoGaps.join(", ")}
              </p>
            )}
          </CardContent>
        )}
      </Card>

      {/* AI Lead Analysis */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-500" />
              AI Lead Analysis
            </CardTitle>
            <CardDescription>
              Fact-grounded summary and service fit using Hugging Face Inference Providers
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleAnalyze} disabled={analyzing}>
              <Sparkles className="h-4 w-4" />
              {analyzing ? "Analyzing..." : "Analyze with AI"}
            </Button>
            <Button variant="outline" onClick={handleQualifyOpportunity} disabled={qualifying}>
              <Sparkles className="h-4 w-4 text-sky-500" />
              {qualifying ? "Qualifying..." : "Qualify Opportunity"}
            </Button>
          </div>
        </CardHeader>
        {qualification && (
          <CardContent className="pt-0 pb-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border border-sky-200 bg-sky-50/70 p-3 text-xs">
              <div>
                <div className="text-slate-500">Buying Intent</div>
                <div className="font-semibold text-slate-900">
                  {qualification.buyingIntentScore} / 100
                </div>
              </div>
              <div>
                <div className="text-slate-500">Conversion Prob.</div>
                <div className="font-semibold text-emerald-700">
                  {qualification.conversionProbability}% ({qualification.priorityTier})
                </div>
              </div>
              <div>
                <div className="text-slate-500">Suggested Channel</div>
                <div className="font-semibold text-sky-700">
                  {qualification.suggestedChannel} (in {qualification.recommendedFollowUpDays}d)
                </div>
              </div>
              <div>
                <div className="text-slate-500">AI Provider</div>
                <div className="font-semibold text-slate-900">{qualification.provider}</div>
              </div>
            </div>
          </CardContent>
        )}
        {analysis && (
          <CardContent className="space-y-4 border-t border-slate-100 pt-4">
            <p className="text-sm text-slate-700">{analysis.business_summary}</p>
            <div className="flex flex-wrap gap-2">
              <Badge variant="default">Website Need: {analysis.potential_website_requirement}</Badge>
              <Badge variant="secondary">
                Confidence: {Math.round(analysis.confidence_score * 100)}%
              </Badge>
              {analysis.possible_digital_services.map((svc) => (
                <Badge key={svc} variant="secondary">
                  {svc}
                </Badge>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                <div className="font-semibold text-slate-700 mb-1">Lead Quality &amp; Approach</div>
                <p className="text-slate-600">{analysis.lead_quality_explanation}</p>
                <p className="text-slate-600 mt-1">{analysis.suggested_approach}</p>
              </div>
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                <div className="font-semibold text-slate-700 mb-1">Known Facts vs. Assumptions</div>
                <p className="text-slate-600">
                  <strong>Facts:</strong> {analysis.known_facts.join("; ") || "None listed"}
                </p>
                <p className="text-slate-600 mt-1">
                  <strong>Assumptions:</strong> {analysis.assumptions.join("; ") || "None"}
                </p>
              </div>
            </div>
          </CardContent>
        )}
      </Card>

      {/* AI Outreach Generator */}
      <Card>
        <CardHeader>
          <CardTitle>AI Outreach Message Generator</CardTitle>
          <CardDescription>
            Drafts require manual review and approval before sending via WhatsApp or Email.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as "English" | "Tamil")}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="English">English</option>
              <option value="Tamil">Tamil (தமிழ்)</option>
            </select>

            <select
              value={tone}
              onChange={(e) => setTone(e.target.value as "professional" | "friendly" | "concise")}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="professional">Professional</option>
              <option value="friendly">Friendly</option>
              <option value="concise">Concise</option>
            </select>

            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as "whatsapp" | "email")}
              className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
            </select>

            <Button onClick={handleGenerateOutreach} disabled={generatingOutreach}>
              <Sparkles className="h-4 w-4" />
              {generatingOutreach ? "Generating..." : "Generate with AI"}
            </Button>
          </div>

          {channel === "email" && (
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Email subject..."
              className="flex h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
            />
          )}

          <textarea
            rows={5}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setHumanApproved(false);
            }}
            placeholder="Generated outreach draft will appear here for editing and approval..."
            className="w-full rounded-md border border-slate-200 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={humanApproved}
                onChange={(e) => setHumanApproved(e.target.checked)}
                disabled={!message.trim()}
                className="rounded border-slate-300 text-sky-600"
              />
              I have reviewed and approved this outbound message
            </label>

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleCopy} disabled={!message}>
                <Copy className="h-3.5 w-3.5" />
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleGenerateOutreach}
                disabled={generatingOutreach}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Regenerate
              </Button>
              <Button size="sm" disabled={!humanApproved || !message.trim()}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approved for Campaign
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* AI Demo Recommendations */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Demo &amp; Media Recommendations</CardTitle>
            <CardDescription>
              Matches existing records from the MediaAsset catalog (no invented URLs)
            </CardDescription>
          </div>
          <Button variant="outline" onClick={handleRecommendDemos} disabled={loadingDemos}>
            <Paperclip className="h-4 w-4" />
            {loadingDemos ? "Matching..." : "Recommend Demos"}
          </Button>
        </CardHeader>
        <CardContent>
          {demos.length === 0 ? (
            <div className="text-sm text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-md">
              Click "Recommend Demos" to match assets from your Media Library.
            </div>
          ) : (
            <div className="space-y-2">
              {demos.map((demo) => (
                <div
                  key={demo.id}
                  className="p-3 rounded-md border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-4"
                >
                  <div>
                    <div className="font-medium text-sm text-slate-900">
                      {demo.title} <Badge variant="secondary">{demo.type}</Badge>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{demo.reason}</p>
                    <a
                      href={demo.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-sky-600 hover:underline"
                    >
                      {demo.url}
                    </a>
                  </div>
                  <Button
                    size="sm"
                    variant={attachedDemoId === demo.id ? "secondary" : "outline"}
                    onClick={() => handleAttachDemo(demo)}
                  >
                    {attachedDemoId === demo.id ? "Attached" : "Attach to Draft"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <CrmWorkflowSection
        business={business}
        teamMembers={teamMembers}
        onUpdated={reloadBusiness}
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Website Audit</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              Deterministic SEO, performance, mobile, accessibility, and conversion checks.
            </p>
          </div>
          <Button
            onClick={handleRunWebsiteAudit}
            disabled={runningAudit || !business.website}
          >
            {runningAudit ? "Auditing Website..." : "Run Website Audit"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {!business.website && (
            <p className="text-sm text-muted-foreground">
              No website URL is recorded for this business.
            </p>
          )}

          {websiteAudit && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <div className="rounded-md border p-3 text-center">
                  <div className="text-xs text-muted-foreground">Overall</div>
                  <div className="text-2xl font-bold">{websiteAudit.overallScore}</div>
                </div>
                <div className="rounded-md border p-3 text-center">
                  <div className="text-xs text-muted-foreground">SEO</div>
                  <div className="text-xl font-semibold">{websiteAudit.seoScore}</div>
                </div>
                <div className="rounded-md border p-3 text-center">
                  <div className="text-xs text-muted-foreground">Performance</div>
                  <div className="text-xl font-semibold">{websiteAudit.performanceScore}</div>
                </div>
                <div className="rounded-md border p-3 text-center">
                  <div className="text-xs text-muted-foreground">Mobile</div>
                  <div className="text-xl font-semibold">{websiteAudit.mobileScore}</div>
                </div>
                <div className="rounded-md border p-3 text-center">
                  <div className="text-xs text-muted-foreground">Accessibility</div>
                  <div className="text-xl font-semibold">{websiteAudit.accessibilityScore}</div>
                </div>
                <div className="rounded-md border p-3 text-center">
                  <div className="text-xs text-muted-foreground">Conversion</div>
                  <div className="text-xl font-semibold">{websiteAudit.conversionScore}</div>
                </div>
              </div>

              {websiteAudit.aiSummary && (
                <div className="rounded-md border bg-muted/40 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">
                      AI Opportunity Summary ({websiteAudit.aiOpportunityTier ?? "MEDIUM"})
                    </span>
                    {websiteAudit.proposalDraft && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setShowProposalDraft((v) => !v)}
                      >
                        {showProposalDraft ? "Hide Proposal Draft" : "Generate Proposal Draft"}
                      </Button>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">{websiteAudit.aiSummary}</p>
                  {showProposalDraft && websiteAudit.proposalDraft && (
                    <pre className="whitespace-pre-wrap rounded bg-background p-3 text-xs border">
                      {websiteAudit.proposalDraft}
                    </pre>
                  )}
                </div>
              )}

              {websiteAudit.issues && websiteAudit.issues.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">
                    Detected Issues ({websiteAudit.issues.length})
                  </h4>
                  <div className="space-y-2">
                    {websiteAudit.issues.map((issue) => (
                      <div key={issue.id} className="rounded-md border p-3 text-sm space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-medium">{issue.title}</span>
                          <span className="text-xs px-2 py-0.5 rounded bg-muted">
                            {issue.severity} · {issue.category}
                          </span>
                        </div>
                        <p className="text-muted-foreground">{issue.description}</p>
                        {issue.evidence && (
                          <p className="text-xs text-muted-foreground">Evidence: {issue.evidence}</p>
                        )}
                        <p className="text-xs">Fix: {issue.recommendedFix}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {auditHistory.length > 0 && (
            <div className="pt-2 border-t space-y-1">
              <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                Previous Audits
              </h4>
              <div className="space-y-1">
                {auditHistory.map((h) => (
                  <div key={h.id} className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{new Date(h.createdAt).toLocaleString()}</span>
                    <span>
                      {h.status} · Score {h.overallScore}/100
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Smart Lead Enrichment</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              Discover and verify missing business contact and profile details from public sources.
            </p>
          </div>
          <Button onClick={handleEnrichBusiness} disabled={enriching}>
            {enriching ? "Enriching..." : "Enrich Business"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {enrichmentJob && (
            <div className="text-xs text-muted-foreground flex items-center justify-between border rounded p-2">
              <span>
                Status: <strong>{enrichmentJob.status}</strong> · Missing:{" "}
                {enrichmentJob.missingFields.length > 0
                  ? enrichmentJob.missingFields.join(", ")
                  : "None"}
              </span>
              <span>{new Date(enrichmentJob.createdAt).toLocaleString()}</span>
            </div>
          )}

          {enrichmentSuggestions.length > 0 ? (
            <div className="space-y-2">
              {enrichmentSuggestions.map((s) => (
                <div key={s.id} className="rounded-md border p-3 text-sm space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium capitalize">
                      {s.fieldName}: {s.suggestedValue}
                    </span>
                    <span className="text-xs px-2 py-0.5 rounded bg-muted">
                      {s.confidence}% confidence · {s.status}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Source: {s.sourceName}
                    {s.sourceUrl ? ` (${s.sourceUrl})` : ""}
                  </p>
                  {s.status === "PENDING" && (
                    <div className="flex gap-2 pt-1">
                      <Button
                        size="sm"
                        onClick={() => handleSuggestionDecision(s.id, "approve")}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleSuggestionDecision(s.id, "reject")}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No enrichment suggestions yet. Click &quot;Enrich Business&quot; to check public sources.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
