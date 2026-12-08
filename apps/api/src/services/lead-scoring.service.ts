import type { NormalizedBusiness } from "@leadflow/shared";

type ScoreableBusiness = Omit<NormalizedBusiness, "leadScore">;

const HIGH_VALUE_CATEGORIES = new Set([
  "Healthcare & Clinic",
  "Dental Clinic",
  "Hospital",
  "Hospitality & Lodging",
  "Restaurant & Dining",
  "Automotive & Repair",
  "Fitness & Wellness",
  "Beauty & Salon",
  "Salon & Grooming",
  "Real Estate",
  "Jewelry",
  "Electronics",
  "Hardware & Construction"
]);

export function calculateLeadScore(business: ScoreableBusiness): number {
  let score = 15; // Base score for verified discovered business

  // Primary LeadFlow signal: businesses without a website have highest outreach potential
  if (!business.hasWebsite) {
    score += 35;
  }

  // Contactability signals
  if (business.phone) {
    score += 25;
  }
  if (business.email) {
    score += 10;
  }
  if (business.address) {
    score += 10;
  }

  if (HIGH_VALUE_CATEGORIES.has(business.category)) {
    score += 5;
  }

  return Math.min(100, Math.max(0, score));
}
