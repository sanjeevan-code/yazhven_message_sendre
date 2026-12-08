import type { NormalizedBusiness } from "@leadflow/shared";
import type { CleanedBusinessRecord } from "./data-cleaning.service.js";

export interface ExistingBusinessFingerprint {
  id: string;
  source: string;
  sourceId: string;
  normalizedName: string;
  phone: string | null;
  city: string | null;
  website?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  dataQualityScore?: number;
}

export interface DeduplicationOutput {
  uniqueNew: NormalizedBusiness[];
  matchedExistingIds: string[];
  duplicatesSkipped: number;
}

export interface DuplicateMatchResult {
  record: CleanedBusinessRecord;
  decision: "NEW" | "DUPLICATE" | "NEEDS_REVIEW" | "INVALID";
  matchedBusinessId: string | null;
  confidence: number;
  reason: string | null;
}

export interface ConfidenceDeduplicationOutput {
  uniqueNew: DuplicateMatchResult[];
  duplicates: DuplicateMatchResult[];
  needsReview: DuplicateMatchResult[];
  invalid: DuplicateMatchResult[];
  matchedExistingIds: string[];
}

function buildNameCityKey(normalizedName: string, city: string | null): string {
  return `${normalizedName}::${(city ?? "").toLowerCase().trim()}`;
}

function extractDomain(website?: string | null): string | null {
  if (!website) return null;
  try {
    const parsed = new URL(website);
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function haversineMeters(
  lat1?: number | null,
  lon1?: number | null,
  lat2?: number | null,
  lon2?: number | null
): number | null {
  if (
    typeof lat1 !== "number" ||
    typeof lon1 !== "number" ||
    typeof lat2 !== "number" ||
    typeof lon2 !== "number"
  ) {
    return null;
  }
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function tokenSimilarity(a: string, b: string): number {
  const tokensA = new Set(a.split(" ").filter((t) => t.length > 1));
  const tokensB = new Set(b.split(" ").filter((t) => t.length > 1));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

function normalizeAddressKey(address?: string | null): string {
  return (address ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSeparateBranch(
  candidate: NormalizedBusiness,
  existing: ExistingBusinessFingerprint
): boolean {
  const dist = haversineMeters(
    candidate.latitude,
    candidate.longitude,
    existing.latitude,
    existing.longitude
  );
  if (dist !== null && dist > 1000) {
    return true;
  }
  const candAddr = normalizeAddressKey(candidate.address);
  const existAddr = normalizeAddressKey(existing.address);
  if (
    candAddr &&
    existAddr &&
    candAddr !== existAddr &&
    tokenSimilarity(candAddr, existAddr) < 0.4 &&
    (!candidate.phone || !existing.phone || candidate.phone !== existing.phone)
  ) {
    return true;
  }
  return false;
}

function matchAgainstPool(
  cleaned: CleanedBusinessRecord,
  pool: ExistingBusinessFingerprint[]
): { matchedBusinessId: string; confidence: number; reason: string; uncertain: boolean } | null {
  const item = cleaned.normalized;

  for (const existing of pool) {
    // 1. Exact source ID match (Place ID / OSM element ID)
    if (existing.source === item.source && existing.sourceId === item.sourceId) {
      return {
        matchedBusinessId: existing.id,
        confidence: 1.0,
        reason: `Exact source match (${item.source}:${item.sourceId})`,
        uncertain: false
      };
    }

    const dist = haversineMeters(
      item.latitude,
      item.longitude,
      existing.latitude,
      existing.longitude
    );

    // 2. Normalized phone match (unless clearly > 2km apart separate branch)
    if (item.phone && existing.phone && item.phone === existing.phone) {
      if (dist === null || dist <= 2000) {
        return {
          matchedBusinessId: existing.id,
          confidence: 0.95,
          reason: `Matched normalized phone (${item.phone})`,
          uncertain: false
        };
      }
    }

    // 3. Website domain match in same city / within 5km
    const candDomain = cleaned.websiteDomain ?? extractDomain(item.website);
    const existDomain = extractDomain(existing.website);
    if (
      candDomain &&
      existDomain &&
      candDomain === existDomain &&
      !["facebook.com", "instagram.com", "wa.me"].includes(candDomain)
    ) {
      const sameCity =
        item.city && existing.city && item.city.toLowerCase() === existing.city.toLowerCase();
      if ((dist !== null && dist <= 5000) || sameCity) {
        return {
          matchedBusinessId: existing.id,
          confidence: 0.9,
          reason: `Matched website domain (${candDomain})`,
          uncertain: false
        };
      }
    }

    // Branch protection: do not merge separate branches with same name at different locations
    if (isSeparateBranch(item, existing)) {
      continue;
    }

    // 4. Exact normalized name + nearby coords (< 300m) or matching address
    if (item.normalizedName && item.normalizedName === existing.normalizedName) {
      const candAddr = normalizeAddressKey(item.address);
      const existAddr = normalizeAddressKey(existing.address);
      if ((dist !== null && dist <= 300) || (candAddr && existAddr && candAddr === existAddr)) {
        return {
          matchedBusinessId: existing.id,
          confidence: 0.92,
          reason: "Exact normalized name with nearby coordinates or matching address",
          uncertain: false
        };
      }
    }

    // 5. Similar business name + nearby coordinates (< 500m) -> flag for manual review
    if (item.normalizedName && existing.normalizedName && dist !== null && dist <= 500) {
      const sim = tokenSimilarity(item.normalizedName, existing.normalizedName);
      if (sim >= 0.65) {
        return {
          matchedBusinessId: existing.id,
          confidence: 0.72,
          reason: `Similar name (${Math.round(sim * 100)}%) within ${Math.round(dist)}m — review`,
          uncertain: true
        };
      }
    }
  }

  return null;
}

export function detectDuplicatesWithConfidence(
  cleanedCandidates: CleanedBusinessRecord[],
  existingRecords: ExistingBusinessFingerprint[]
): ConfidenceDeduplicationOutput {
  const pool: ExistingBusinessFingerprint[] = [...existingRecords];
  const uniqueNew: DuplicateMatchResult[] = [];
  const duplicates: DuplicateMatchResult[] = [];
  const needsReview: DuplicateMatchResult[] = [];
  const invalid: DuplicateMatchResult[] = [];
  const matchedExistingIds = new Set<string>();

  for (const record of cleanedCandidates) {
    if (record.cleaningStatus === "INVALID") {
      invalid.push({
        record,
        decision: "INVALID",
        matchedBusinessId: null,
        confidence: 0,
        reason: record.validationErrors.join("; ") || "Invalid record"
      });
      continue;
    }

    const match = matchAgainstPool(record, pool);
    if (match) {
      if (match.uncertain) {
        needsReview.push({
          record: { ...record, cleaningStatus: "NEEDS_REVIEW" },
          decision: "NEEDS_REVIEW",
          matchedBusinessId: match.matchedBusinessId,
          confidence: match.confidence,
          reason: match.reason
        });
      } else {
        if (!match.matchedBusinessId.startsWith("batch:")) {
          matchedExistingIds.add(match.matchedBusinessId);
        }
        duplicates.push({
          record: { ...record, cleaningStatus: "DUPLICATE" },
          decision: "DUPLICATE",
          matchedBusinessId: match.matchedBusinessId,
          confidence: match.confidence,
          reason: match.reason
        });
      }
      continue;
    }

    if (record.cleaningStatus === "NEEDS_REVIEW") {
      needsReview.push({
        record,
        decision: "NEEDS_REVIEW",
        matchedBusinessId: null,
        confidence: 0,
        reason: record.validationErrors.join("; ") || "Requires manual review"
      });
      continue;
    }

    uniqueNew.push({
      record,
      decision: "NEW",
      matchedBusinessId: null,
      confidence: 0,
      reason: null
    });

    // Add accepted item to in-batch pool for intra-batch deduplication
    pool.push({
      id: `batch:${record.normalized.source}:${record.normalized.sourceId}`,
      source: record.normalized.source,
      sourceId: record.normalized.sourceId,
      normalizedName: record.normalized.normalizedName,
      phone: record.normalized.phone,
      city: record.normalized.city,
      website: record.normalized.website,
      address: record.normalized.address,
      latitude: record.normalized.latitude,
      longitude: record.normalized.longitude,
      dataQualityScore: record.dataQualityScore
    });
  }

  return {
    uniqueNew,
    duplicates,
    needsReview,
    invalid,
    matchedExistingIds: Array.from(matchedExistingIds)
  };
}

/**
 * Legacy helper preserved for backward compatibility with existing tests.
 */
export function deduplicateBusinesses(
  candidates: NormalizedBusiness[],
  existingRecords: ExistingBusinessFingerprint[]
): DeduplicationOutput {
  const seenSourceKeys = new Set<string>();
  const seenPhones = new Map<string, string>();
  const seenNameCity = new Map<string, string>();

  for (const existing of existingRecords) {
    seenSourceKeys.add(`${existing.source}:${existing.sourceId}`);
    if (existing.phone) {
      seenPhones.set(existing.phone, existing.id);
    }
    seenNameCity.set(buildNameCityKey(existing.normalizedName, existing.city), existing.id);
  }

  const batchSourceKeys = new Set<string>();
  const batchPhones = new Set<string>();
  const batchNameCity = new Set<string>();

  const uniqueNew: NormalizedBusiness[] = [];
  const matchedExistingIds = new Set<string>();
  let duplicatesSkipped = 0;

  for (const item of candidates) {
    if (!item.normalizedName) {
      duplicatesSkipped += 1;
      continue;
    }

    const sourceKey = `${item.source}:${item.sourceId}`;
    const nameCityKey = buildNameCityKey(item.normalizedName, item.city);

    if (seenSourceKeys.has(sourceKey)) {
      const match = existingRecords.find((r) => `${r.source}:${r.sourceId}` === sourceKey);
      if (match) matchedExistingIds.add(match.id);
      duplicatesSkipped += 1;
      continue;
    }

    if (item.phone && seenPhones.has(item.phone)) {
      const existingId = seenPhones.get(item.phone);
      if (existingId) matchedExistingIds.add(existingId);
      duplicatesSkipped += 1;
      continue;
    }

    if (seenNameCity.has(nameCityKey)) {
      const existingId = seenNameCity.get(nameCityKey);
      if (existingId) matchedExistingIds.add(existingId);
      duplicatesSkipped += 1;
      continue;
    }

    if (
      batchSourceKeys.has(sourceKey) ||
      (item.phone && batchPhones.has(item.phone)) ||
      batchNameCity.has(nameCityKey)
    ) {
      duplicatesSkipped += 1;
      continue;
    }

    batchSourceKeys.add(sourceKey);
    if (item.phone) batchPhones.add(item.phone);
    batchNameCity.add(nameCityKey);
    uniqueNew.push(item);
  }

  return {
    uniqueNew,
    matchedExistingIds: Array.from(matchedExistingIds),
    duplicatesSkipped
  };
}
