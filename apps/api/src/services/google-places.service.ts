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
