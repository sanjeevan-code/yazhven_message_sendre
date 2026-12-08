import { z } from "zod";
import { prisma } from "@leadflow/database";
import { normalizeToE164 } from "./phone.js";

export const WebsiteStatusFilterSchema = z.enum([
  "all",
  "no_website",
  "has_website",
  "needs_improvement",
  "unknown"
]);

export type WebsiteStatusFilter = z.infer<typeof WebsiteStatusFilterSchema>;

export interface EligibilityBreakdown {
  totalInCategory: number;
  withValidPhone: number;
  withOptIn: number;
  withoutOptIn: number;
  suppressed: number;
  excludedByScore: number;
  excludedByWebsiteStatus: number;
  eligibleCount: number;
}

export function isValidPhoneNumber(phone: string | null | undefined): boolean {
  return normalizeToE164(phone) !== null;
}

export function normalizePhoneForComparison(phone: string | null | undefined): string {
  if (!phone) return "";
  const e164 = normalizeToE164(phone);
  return e164 ? e164.replace(/\D/g, "") : phone.replace(/\D/g, "");
}

export function matchesWebsiteStatus(
  biz: { hasWebsite: boolean; website: string | null; buyingSignals?: unknown },
  websiteStatus: WebsiteStatusFilter
): boolean {
  if (websiteStatus === "no_website") return !biz.hasWebsite;
  if (websiteStatus === "has_website") return biz.hasWebsite;
  if (websiteStatus === "needs_improvement") {
    return biz.hasWebsite && biz.buyingSignals !== null && biz.buyingSignals !== undefined;
  }
  if (websiteStatus === "unknown") return !biz.hasWebsite && biz.website === null;
  return true;
}

/**
 * Builds the Prisma `where` conditions for common WhatsApp campaign filters
 * (`minLeadScore` and `websiteStatus`).
 */
export function buildWhatsAppCampaignWhere(
  minLeadScore: number,
  websiteStatus: WebsiteStatusFilter
): Record<string, unknown> {
  const whereClause: Record<string, unknown> = {
    leadScore: { gte: minLeadScore }
  };

  if (websiteStatus === "no_website") {
    whereClause.hasWebsite = false;
  } else if (websiteStatus === "has_website") {
    whereClause.hasWebsite = true;
  } else if (websiteStatus === "needs_improvement") {
    whereClause.hasWebsite = true;
    whereClause.buyingSignals = { not: null };
  } else if (websiteStatus === "unknown") {
    whereClause.website = null;
    whereClause.hasWebsite = false;
  }

  return whereClause;
}

/**
 * Single source of truth for evaluating recipient eligibility and exclusion
 * breakdown across both recipient preview and category campaign queuing.
 */
export async function evaluateCategoryRecipients(
  category: { id: string; name: string },
  filters: { minLeadScore: number; websiteStatus: WebsiteStatusFilter }
) {
  const [businesses, suppressions] = await Promise.all([
    prisma.business.findMany({
      where: {
        OR: [{ categoryId: category.id }, { category: category.name }]
      },
      orderBy: [{ leadScore: "desc" }, { createdAt: "desc" }]
    }),
    prisma.suppression.findMany({ where: { channel: "WHATSAPP" } })
  ]);

  const suppressedRaw = new Set(suppressions.map((s) => s.value));
  const suppressedNormalized = new Set(
    suppressions.map((s) => normalizePhoneForComparison(s.value)).filter(Boolean)
  );

  const breakdown: EligibilityBreakdown = {
    totalInCategory: businesses.length,
    withValidPhone: 0,
    withOptIn: 0,
    withoutOptIn: 0,
    suppressed: 0,
    excludedByScore: 0,
    excludedByWebsiteStatus: 0,
    eligibleCount: 0
  };

  const recipients = businesses.map((b) => {
    const validPhone = isValidPhoneNumber(b.phone);
    const normPhone = normalizePhoneForComparison(b.phone);
    const isSuppressed =
      Boolean(b.phone && suppressedRaw.has(b.phone)) ||
      Boolean(normPhone && suppressedNormalized.has(normPhone));
    const scoreMatches = b.leadScore >= filters.minLeadScore;
    const websiteMatches = matchesWebsiteStatus(b, filters.websiteStatus);

    if (validPhone) breakdown.withValidPhone += 1;
    if (b.whatsappOptIn) breakdown.withOptIn += 1;
    else breakdown.withoutOptIn += 1;
    if (isSuppressed) breakdown.suppressed += 1;
    if (!scoreMatches) breakdown.excludedByScore += 1;
    if (!websiteMatches) breakdown.excludedByWebsiteStatus += 1;

    let ineligibleReason: string | null = null;
    if (!scoreMatches) {
      ineligibleReason = `Lead score ${b.leadScore} below minimum (${filters.minLeadScore})`;
    } else if (!websiteMatches) {
      ineligibleReason = `Excluded by website status (${filters.websiteStatus})`;
    } else if (!validPhone) {
      ineligibleReason = "Missing or invalid phone number";
    } else if (isSuppressed) {
      ineligibleReason = "On suppression / opt-out list";
    } else if (!b.whatsappOptIn) {
      ineligibleReason = "Missing explicit WhatsApp opt-in";
    }

    const eligible = ineligibleReason === null;
    if (eligible) breakdown.eligibleCount += 1;

    return {
      id: b.id,
      name: b.name,
      category: b.category,
      city: b.city,
      state: b.state,
      phone: b.phone,
      website: b.website,
      hasWebsite: b.hasWebsite,
      leadScore: b.leadScore,
      whatsappOptIn: b.whatsappOptIn,
      eligible,
      ineligibleReason
    };
  });

  return { breakdown, recipients };
}
