export type WebsiteStatusFilter =
  | "all"
  | "no_website"
  | "has_website"
  | "needs_improvement"
  | "unknown";

export interface CommonCampaignSettings {
  accountId: string;
  templateId: string;
  minLeadScore: number;
  websiteStatus: WebsiteStatusFilter;
}

export const COMMON_CAMPAIGN_SETTINGS_KEY = "leadflow_wa_common_settings";

export const WEBSITE_STATUS_OPTIONS: Array<{ value: WebsiteStatusFilter; label: string }> = [
  { value: "all", label: "All Businesses" },
  { value: "no_website", label: "No Website" },
  { value: "has_website", label: "Website Available" },
  { value: "needs_improvement", label: "Website Needs Improvement" },
  { value: "unknown", label: "Website Status Unknown" }
];

export function clampMinLeadScore(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function loadCommonCampaignSettings(): CommonCampaignSettings {
  try {
    const raw = localStorage.getItem(COMMON_CAMPAIGN_SETTINGS_KEY);
    if (!raw) {
      return { accountId: "", templateId: "", minLeadScore: 0, websiteStatus: "all" };
    }
    const parsed = JSON.parse(raw) as Partial<CommonCampaignSettings>;
    const validStatus = WEBSITE_STATUS_OPTIONS.some((opt) => opt.value === parsed.websiteStatus)
      ? (parsed.websiteStatus as WebsiteStatusFilter)
      : "all";
    return {
      accountId: typeof parsed.accountId === "string" ? parsed.accountId : "",
      templateId: typeof parsed.templateId === "string" ? parsed.templateId : "",
      minLeadScore: clampMinLeadScore(Number(parsed.minLeadScore ?? 0)),
      websiteStatus: validStatus
    };
  } catch {
    return { accountId: "", templateId: "", minLeadScore: 0, websiteStatus: "all" };
  }
}

export function saveCommonCampaignSettings(settings: CommonCampaignSettings): void {
  try {
    localStorage.setItem(COMMON_CAMPAIGN_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
