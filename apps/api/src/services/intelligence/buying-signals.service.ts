export type BuyingSignalType =
  | "NO_WEBSITE"
  | "NO_ONLINE_BOOKING"
  | "NO_SCHEMA_MARKUP"
  | "STALE_BLOG"
  | "TECH_STACK"
  | "REVIEW_RATING"
  | "REVIEW_COUNT";

export interface BuyingSignal {
  type: BuyingSignalType;
  severity: "high" | "medium" | "low";
  evidence: string;
}

export interface BuyingSignalInput {
  hasWebsite: boolean;
  hasOnlineBooking?: boolean;
  hasSchemaMarkup?: boolean;
  staleContentYear?: number | null;
  technologies?: string[];
  reviewRating?: number | null;
  reviewCount?: number | null;
}

export function detectBuyingSignals(input: BuyingSignalInput): BuyingSignal[] {
  const signals: BuyingSignal[] = [];

  if (!input.hasWebsite) {
    signals.push({
      type: "NO_WEBSITE",
      severity: "high",
      evidence: "No dedicated business website detected."
    });
    return signals;
  }

  if (input.hasOnlineBooking === false) {
    signals.push({
      type: "NO_ONLINE_BOOKING",
      severity: "medium",
      evidence: "Website does not show an online booking or appointment link."
    });
  }

  if (input.hasSchemaMarkup === false) {
    signals.push({
      type: "NO_SCHEMA_MARKUP",
      severity: "medium",
      evidence: "Missing Schema.org / JSON-LD structured data for local SEO."
    });
  }

  const currentYear = new Date().getFullYear();
  if (input.staleContentYear && input.staleContentYear <= currentYear - 2) {
    signals.push({
      type: "STALE_BLOG",
      severity: "low",
      evidence: `Latest detected year/copyright on page is ${input.staleContentYear}.`
    });
  }

  if (input.technologies && input.technologies.length > 0) {
    signals.push({
      type: "TECH_STACK",
      severity: "low",
      evidence: `Detected stack: ${input.technologies.join(", ")}.`
    });
  }

  if (typeof input.reviewRating === "number" && input.reviewRating < 4.0) {
    signals.push({
      type: "REVIEW_RATING",
      severity: "medium",
      evidence: `Public review rating is ${input.reviewRating.toFixed(1)}.`
    });
  }

  if (typeof input.reviewCount === "number" && input.reviewCount < 15) {
    signals.push({
      type: "REVIEW_COUNT",
      severity: "low",
      evidence: `Low public review count (${input.reviewCount}).`
    });
  }

  return signals;
}
