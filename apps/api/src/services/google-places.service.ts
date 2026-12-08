import type { GeocodedPlace, RawDiscoveredBusiness } from "@leadflow/shared";
import { env } from "../config/env.js";
import { isCommercialBusiness } from "./business-normalization.service.js";

interface GooglePlaceItem {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  primaryType?: string;
  primaryTypeDisplayName?: { text?: string };
  rating?: number;
  userRatingCount?: number;
}

interface GooglePlacesSearchResponse {
  places?: GooglePlaceItem[];
  nextPageToken?: string;
  error?: { code?: number; message?: string; status?: string };
}

const SEARCH_QUERIES = [
  "businesses",
  "shops and retail stores",
  "restaurants and cafes",
  "clinics hospitals and pharmacies",
  "car repair salons and local services"
];

export function isGooglePlacesConfigured(): boolean {
  return Boolean(env.GOOGLE_PLACES_API_KEY?.trim());
}

export async function discoverGooglePlacesBusinesses(
  place: GeocodedPlace,
  fetchImpl: typeof fetch = fetch
): Promise<RawDiscoveredBusiness[]> {
  const apiKey = env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey) {
    return [];
  }

  const seenIds = new Set<string>();
  const discovered: RawDiscoveredBusiness[] = [];
  const locationLabel = place.city
    ? [place.city, place.state, place.country].filter(Boolean).join(", ")
    : place.placeName;

  for (const topic of SEARCH_QUERIES) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const response = await fetchImpl("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask":
            "places.id,places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.primaryType,places.primaryTypeDisplayName,places.rating,places.userRatingCount"
        },
        body: JSON.stringify({
          textQuery: `${topic} in ${locationLabel}`,
          maxResultCount: 20,
          locationBias: {
            circle: {
              center: {
                latitude: place.latitude,
                longitude: place.longitude
              },
              radius: 10000.0
            }
          }
        }),
        signal: controller.signal
      });

      const data = (await response.json()) as GooglePlacesSearchResponse;
      if (!response.ok) {
        throw new Error(
          data.error?.message || `Google Places API failed with HTTP ${response.status}`
        );
      }

      for (const item of data.places ?? []) {
        if (!item.id || seenIds.has(item.id)) continue;
        const name = item.displayName?.text?.trim();
        if (!name) continue;
        seenIds.add(item.id);

        const candidate: RawDiscoveredBusiness = {
          source: "GOOGLE_PLACES",
          sourceId: item.id,
          name,
          categoryRaw: item.primaryTypeDisplayName?.text || item.primaryType || "business",
          phone: item.internationalPhoneNumber || item.nationalPhoneNumber,
          website: item.websiteUri,
          address: item.formattedAddress,
          city: place.city,
          state: place.state,
          country: place.country,
          latitude: item.location?.latitude,
          longitude: item.location?.longitude,
          rawPayload: item as unknown as Record<string, unknown>
        };
        if (isCommercialBusiness(candidate)) {
          discovered.push(candidate);
        }
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  return discovered;
}

const placesLookupCache = new Map<string, { phone?: string; website?: string }>();
let dailyPlacesLookupDate = new Date().toISOString().slice(0, 10);
let dailyPlacesLookupCount = 0;

export async function enrichMissingBusinessContact(params: {
  name: string;
  location: string;
  dailyLimit?: number;
  redis?: { incr: (k: string) => Promise<number>; expire: (k: string, s: number) => Promise<unknown> };
}): Promise<{
  phone?: string;
  website?: string;
  phoneSource?: "google_places";
  websiteSource?: "google_places";
  skippedReason?: string;
}> {
  if (!isGooglePlacesConfigured()) {
    return { skippedReason: "GOOGLE_PLACES_API_KEY_MISSING" };
  }

  const cacheKey = `${params.name.trim().toLowerCase()}|${params.location.trim().toLowerCase()}`;
  const cached = placesLookupCache.get(cacheKey);
  if (cached) {
    return {
      ...cached,
      phoneSource: cached.phone ? "google_places" : undefined,
      websiteSource: cached.website ? "google_places" : undefined
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const limit = params.dailyLimit ?? env.DAILY_PLACES_LIMIT ?? 50;

  if (params.redis) {
    const redisKey = `places:daily-count:${today}`;
    const count = await params.redis.incr(redisKey);
    if (count === 1) {
      await params.redis.expire(redisKey, 86400);
    }
    if (count > limit) {
      return { skippedReason: "DAILY_SPEND_LIMIT_REACHED" };
    }
  } else {
    if (dailyPlacesLookupDate !== today) {
      dailyPlacesLookupDate = today;
      dailyPlacesLookupCount = 0;
    }
    if (dailyPlacesLookupCount >= limit) {
      return { skippedReason: "DAILY_SPEND_LIMIT_REACHED" };
    }
    dailyPlacesLookupCount += 1;
  }
  try {
    const query = encodeURIComponent(`${params.name} ${params.location}`);
    const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${query}&key=${env.GOOGLE_PLACES_API_KEY}`;
    const res = await fetch(url);
    if (!res.ok) return { skippedReason: `HTTP_${res.status}` };
    const data = (await res.json()) as {
      results?: Array<{ formatted_phone_number?: string; website?: string }>;
    };
    const first = data.results?.[0];
    const result = {
      phone: first?.formatted_phone_number,
      website: first?.website
    };
    placesLookupCache.set(cacheKey, result);
    return {
      ...result,
      phoneSource: result.phone ? "google_places" : undefined,
      websiteSource: result.website ? "google_places" : undefined
    };
  } catch {
    return { skippedReason: "LOOKUP_FAILED" };
  }
}
