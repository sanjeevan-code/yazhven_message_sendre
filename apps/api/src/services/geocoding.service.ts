import type { GeocodedPlace } from "@leadflow/shared";
import { env } from "../config/env.js";

interface NominatimResult {
  place_id: number;
  osm_type?: string;
  osm_id?: number;
  class?: string;
  type?: string;
  lat: string;
  lon: string;
  display_name: string;
  boundingbox?: [string, string, string, string];
  address?: {
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state_district?: string;
    state?: string;
    country?: string;
  };
}

let lastNominatimCallMs = 0;

async function respectNominatimRateLimit(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastNominatimCallMs;
  if (elapsed < 1100) {
    await new Promise((resolve) => setTimeout(resolve, 1100 - elapsed));
  }
  lastNominatimCallMs = Date.now();
}

export async function geocodePlace(placeName: string): Promise<GeocodedPlace> {
  await respectNominatimRateLimit();

  const url = new URL("/search", env.NOMINATIM_BASE_URL);
  url.searchParams.set("q", placeName);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "5");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        "User-Agent": env.OSM_USER_AGENT,
        Accept: "application/json"
      },
      signal: controller.signal
    });

    if (response.status === 429 || response.status === 503) {
      throw new Error("Nominatim rate limit reached. Please retry shortly.");
    }

    if (!response.ok) {
      throw new Error(`Geocoding failed with HTTP ${response.status}`);
    }

    const results = (await response.json()) as NominatimResult[];
    if (!results.length) {
      throw new Error(`Could not find geographic boundaries for "${placeName}"`);
    }

    const match =
      results.find(
        (r) =>
          r.class === "boundary" ||
          (r.class === "place" && ["city", "town", "municipality", "county"].includes(r.type ?? ""))
      ) ?? results[0];

    const lat = Number(match.lat);
    const lon = Number(match.lon);
    const [southStr, northStr, westStr, eastStr] = match.boundingbox ?? [
      String(lat - 0.05),
      String(lat + 0.05),
      String(lon - 0.05),
      String(lon + 0.05)
    ];

    // Ensure at least ~0.08 deg (~9km) span when Nominatim returns a point-sized box
    const minSpan = 0.08;
    let south = Number(southStr);
    let north = Number(northStr);
    let west = Number(westStr);
    let east = Number(eastStr);
    if (north - south < minSpan) {
      south = lat - minSpan / 2;
      north = lat + minSpan / 2;
    }
    if (east - west < minSpan) {
      west = lon - minSpan / 2;
      east = lon + minSpan / 2;
    }

    const addr = match.address ?? {};
    const city = addr.city ?? addr.town ?? addr.village ?? addr.county;

    return {
      placeName,
      displayName: match.display_name,
      city,
      state: addr.state,
      country: addr.country,
      latitude: lat,
      longitude: lon,
      boundingBox: {
        south: Number(south.toFixed(6)),
        north: Number(north.toFixed(6)),
        west: Number(west.toFixed(6)),
        east: Number(east.toFixed(6))
      },
      osmType: match.osm_type,
      osmId: match.osm_id ? String(match.osm_id) : undefined
    };
  } finally {
    clearTimeout(timeout);
  }
}
