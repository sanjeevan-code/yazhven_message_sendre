import type { NormalizedBusiness, RawDiscoveredBusiness } from "@leadflow/shared";
import { validateAndNormalizeWebsite } from "./website-detection.service.js";
import { calculateLeadScore } from "./lead-scoring.service.js";
import { validateAndNormalizePhone } from "../utils/phone.js";
import {
  normalizeCategory,
  normalizeName
} from "./business-normalization.service.js";

export type CleaningClassification =
  | "CLEAN_VALID"
  | "VALID_INCOMPLETE"
  | "DUPLICATE"
  | "INVALID"
  | "NEEDS_REVIEW";

export interface CleanedBusinessRecord {
  raw: RawDiscoveredBusiness;
  originalName: string;
  originalAddress: string | null;
  normalized: NormalizedBusiness;
  websiteDomain: string | null;
  dataQualityScore: number;
  cleaningStatus: CleaningClassification;
  validationErrors: string[];
  cleanedAt: Date;
}

const PLACEHOLDER_NAMES = new Set(["n/a", "na", "none", "unknown", "null", "undefined", "-"]);

export function cleanBusinessName(rawName: string): {
  cleaned: string;
  original: string;
  valid: boolean;
  error?: string;
} {
  const original = rawName ?? "";
  // Strip control / zero-width chars, normalize smart quotes & repeated spaces
  const cleaned = original
    .replace(/[\u200B-\u200D\uFEFF\p{Cc}]/gu, "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/^[|,\-–—:;.\s]+|[|,\-–—:;.\s]+$/g, "")
    .trim();

  if (!cleaned || cleaned.length < 2 || PLACEHOLDER_NAMES.has(cleaned.toLowerCase())) {
    return {
      cleaned: cleaned || original.trim(),
      original,
      valid: false,
      error: "Missing or invalid business name"
    };
  }

  return { cleaned, original, valid: true };
}

export function cleanAddress(rawAddress?: string | null): {
  cleaned: string | null;
  original: string | null;
} {
  if (!rawAddress) return { cleaned: null, original: null };
  const original = rawAddress;
  const cleaned = rawAddress
    .replace(/[\u200B-\u200D\uFEFF\p{Cc}]/gu, "")
    .replace(/\s*,\s*/g, ", ")
    .replace(/(,\s*){2,}/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/^,\s*|\s*,$/g, "")
    .trim();
  return {
    cleaned: cleaned.length > 0 ? cleaned : null,
    original
  };
}

export function cleanAndValidatePhone(rawPhone?: string | null): {
  normalized: string | null;
  error?: string;
} {
  if (!rawPhone || !rawPhone.trim()) {
    return { normalized: null };
  }
  const first = rawPhone.split(/[;,/]/)[0]?.trim() ?? "";
  if (!first) return { normalized: null };

  const res = validateAndNormalizePhone(first, "IN", false);
  if (!res.valid || !res.normalizedPhone) {
    return { normalized: null, error: `Invalid phone number: ${first}` };
  }
  return { normalized: res.normalizedPhone };
}

export function cleanAndValidateEmail(rawEmail?: string | null): {
  normalized: string | null;
  error?: string;
} {
  if (!rawEmail || !rawEmail.trim()) {
    return { normalized: null };
  }
  const first = rawEmail.split(/[;,]/)[0]?.trim().toLowerCase() ?? "";
  if (!first) return { normalized: null };

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!emailRegex.test(first)) {
    return { normalized: null, error: `Invalid email address: ${first}` };
  }
  return { normalized: first };
}

export function validateCoordinates(
  lat?: number | null,
  lng?: number | null
): { latitude: number | null; longitude: number | null; valid: boolean; error?: string } {
  if (lat === undefined || lat === null || lng === undefined || lng === null) {
    return { latitude: null, longitude: null, valid: false };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { latitude: null, longitude: null, valid: false, error: "Non-finite coordinates" };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
    return { latitude: null, longitude: null, valid: false, error: "Out-of-range coordinates" };
  }
  return { latitude: lat, longitude: lng, valid: true };
}

function getSourceReliabilityPoints(source: RawDiscoveredBusiness["source"]): number {
  if (source === "GOOGLE_PLACES") return 10;
  if (source === "CSV_IMPORT") return 8;
  return 7; // OVERPASS / OPENSTREETMAP
}

export function calculateDataQualityScore(input: {
  nameValid: boolean;
  hasValidPhone: boolean;
  hasAddress: boolean;
  hasValidWebsite: boolean;
  hasValidEmail: boolean;
  hasValidCoords: boolean;
  source: RawDiscoveredBusiness["source"];
}): number {
  let score = 0;
  if (input.nameValid) score += 20;
  if (input.hasValidPhone) score += 20;
  if (input.hasAddress) score += 15;
  if (input.hasValidWebsite) score += 15;
  if (input.hasValidEmail) score += 10;
  if (input.hasValidCoords) score += 10;
  score += getSourceReliabilityPoints(input.source);
  return Math.max(0, Math.min(100, score));
}

export function cleanAndValidateBusiness(raw: RawDiscoveredBusiness): CleanedBusinessRecord {
  const validationErrors: string[] = [];

  const nameRes = cleanBusinessName(raw.name);
  if (!nameRes.valid && nameRes.error) {
    validationErrors.push(nameRes.error);
  }

  const phoneRes = cleanAndValidatePhone(raw.phone);
  if (phoneRes.error) validationErrors.push(phoneRes.error);

  const emailRes = cleanAndValidateEmail(raw.email);
  if (emailRes.error) validationErrors.push(emailRes.error);

  const addrRes = cleanAddress(raw.address);
  const websiteRes = validateAndNormalizeWebsite(raw.website);
  if (websiteRes.invalidReason) {
    validationErrors.push(websiteRes.invalidReason);
  }

  const coordRes = validateCoordinates(raw.latitude, raw.longitude);
  if (coordRes.error) validationErrors.push(coordRes.error);

  const category = normalizeCategory(raw.categoryRaw);
  const city = cleanAddress(raw.city).cleaned;
  const state = cleanAddress(raw.state).cleaned;
  const country = cleanAddress(raw.country).cleaned;

  const partial = {
    source: raw.source,
    sourceId: raw.sourceId,
    name: nameRes.cleaned,
    normalizedName: normalizeName(nameRes.cleaned),
    category,
    phone: phoneRes.normalized,
    email: emailRes.normalized,
    website: websiteRes.normalizedUrl,
    address: addrRes.cleaned,
    city,
    state,
    country,
    latitude: coordRes.latitude,
    longitude: coordRes.longitude,
    hasWebsite: websiteRes.hasWebsite,
    rawPayload: raw.rawPayload
  };

  const normalized: NormalizedBusiness = {
    ...partial,
    leadScore: calculateLeadScore(partial)
  };

  const dataQualityScore = calculateDataQualityScore({
    nameValid: nameRes.valid,
    hasValidPhone: Boolean(phoneRes.normalized),
    hasAddress: Boolean(addrRes.cleaned),
    hasValidWebsite: Boolean(websiteRes.normalizedUrl),
    hasValidEmail: Boolean(emailRes.normalized),
    hasValidCoords: coordRes.valid,
    source: raw.source
  });

  let cleaningStatus: CleaningClassification;
  if (!nameRes.valid || coordRes.error) {
    cleaningStatus = "INVALID";
  } else if (validationErrors.length >= 2) {
    cleaningStatus = "NEEDS_REVIEW";
  } else if (!phoneRes.normalized && !websiteRes.normalizedUrl) {
    cleaningStatus = "VALID_INCOMPLETE";
  } else if (validationErrors.length > 0 || !addrRes.cleaned) {
    cleaningStatus = "VALID_INCOMPLETE";
  } else {
    cleaningStatus = "CLEAN_VALID";
  }

  return {
    raw,
    originalName: nameRes.original,
    originalAddress: addrRes.original,
    normalized,
    websiteDomain: websiteRes.domain,
    dataQualityScore,
    cleaningStatus,
    validationErrors,
    cleanedAt: new Date()
  };
}
