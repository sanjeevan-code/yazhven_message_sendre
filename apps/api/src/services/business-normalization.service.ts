import type { NormalizedBusiness, RawDiscoveredBusiness } from "@leadflow/shared";
import { detectWebsite } from "./website-detection.service.js";
import { calculateLeadScore } from "./lead-scoring.service.js";
import { validateAndNormalizePhone } from "../utils/phone.js";

const CATEGORY_MAP: Record<string, string> = {
  restaurant: "Restaurant & Dining",
  cafe: "Cafe & Bakery",
  bakery: "Cafe & Bakery",
  fast_food: "Fast Food",
  pharmacy: "Pharmacy & Medical",
  clinic: "Healthcare & Clinic",
  hospital: "Hospital",
  dentist: "Dental Clinic",
  doctors: "Healthcare & Clinic",
  veterinary: "Veterinary",
  supermarket: "Supermarket & Grocery",
  convenience: "Grocery & Retail",
  clothes: "Apparel & Fashion",
  electronics: "Electronics",
  mobile_phone: "Mobile & Telecom",
  hardware: "Hardware & Construction",
  furniture: "Furniture & Home",
  jewellery: "Jewelry",
  beauty: "Beauty & Salon",
  hairdresser: "Salon & Grooming",
  beauty_salon: "Beauty & Salon",
  car_repair: "Automotive & Repair",
  car_wash: "Automotive & Repair",
  fuel: "Fuel Station",
  bank: "Banking & Finance",
  hotel: "Hospitality & Lodging",
  guest_house: "Hospitality & Lodging",
  gym: "Fitness & Wellness",
  fitness_centre: "Fitness & Wellness",
  school: "Education",
  college: "Education"
};

const NON_COMMERCIAL_CATEGORY_KEYS = new Set([
  "government",
  "police",
  "post_office",
  "courthouse",
  "townhall",
  "fire_station",
  "prison",
  "place_of_worship",
  "community_centre",
  "library",
  "public_building",
  "embassy",
  "diplomatic"
]);

const NON_COMMERCIAL_NAME_REGEX =
  /\b(government|govt|municipality|municipal|taluk|collectorate|panchayat|police|courthouse|court|post office|rto|tneb|tangedco|sub\s*registrar|vao|village\s*administrative|public\s*works|pwd|forest\s*office|treasury|primary\s*health\s*centre|government\s*school|government\s*hospital)\b/i;

export function isCommercialBusiness(raw: RawDiscoveredBusiness): boolean {
  const catKey = (raw.categoryRaw ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  if (NON_COMMERCIAL_CATEGORY_KEYS.has(catKey)) {
    return false;
  }

  const tags = (raw.rawPayload as { tags?: Record<string, string> })?.tags;
  if (tags) {
    if (tags.government || tags.office === "government" || tags.operator_type === "government") {
      return false;
    }
    if (tags.amenity && NON_COMMERCIAL_CATEGORY_KEYS.has(tags.amenity)) {
      return false;
    }
  }

  if (NON_COMMERCIAL_NAME_REGEX.test(raw.name)) {
    return false;
  }

  return true;
}

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCategory(raw?: string): string {
  if (!raw) return "General Business";
  const key = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (CATEGORY_MAP[key]) {
    return CATEGORY_MAP[key];
  }
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function normalizePhone(raw?: string): string | null {
  if (!raw) return null;
  const first = raw.split(/[;,/]/)[0]?.trim() ?? "";
  if (!first) return null;
  const result = validateAndNormalizePhone(first, "IN", false);
  return result.valid && result.normalizedPhone ? result.normalizedPhone : null;
}

export function normalizeEmail(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.split(/[;,]/)[0]?.trim().toLowerCase() ?? "";
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(trimmed) ? trimmed : null;
}

function cleanOptionalText(value?: string): string | null {
  if (!value) return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeBusiness(raw: RawDiscoveredBusiness): NormalizedBusiness {
  const cleanName = raw.name.replace(/\s+/g, " ").trim();
  const category = normalizeCategory(raw.categoryRaw);
  const phone = normalizePhone(raw.phone);
  const email = normalizeEmail(raw.email);
  const address = cleanOptionalText(raw.address);
  const city = cleanOptionalText(raw.city);
  const state = cleanOptionalText(raw.state);
  const country = cleanOptionalText(raw.country);

  const websiteResult = detectWebsite(raw.website);

  const partial = {
    source: raw.source,
    sourceId: raw.sourceId,
    name: cleanName,
    normalizedName: normalizeName(cleanName),
    category,
    phone,
    email,
    website: websiteResult.normalizedUrl,
    address,
    city,
    state,
    country,
    latitude: typeof raw.latitude === "number" && Number.isFinite(raw.latitude) ? raw.latitude : null,
    longitude:
      typeof raw.longitude === "number" && Number.isFinite(raw.longitude) ? raw.longitude : null,
    hasWebsite: websiteResult.hasWebsite,
    rawPayload: raw.rawPayload
  };

  return {
    ...partial,
    leadScore: calculateLeadScore(partial)
  };
}
