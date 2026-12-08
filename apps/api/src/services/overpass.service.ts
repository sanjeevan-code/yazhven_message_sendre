import type { BoundingBox } from "@leadflow/shared";
import { env } from "../config/env.js";

export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: {
    lat: number;
    lon: number;
  };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
  remark?: string;
}

const OVERPASS_FALLBACK_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];

function splitBoundingBoxIfLarge(bbox: BoundingBox): BoundingBox[] {
  const maxSpan = 0.12;
  const latMid = (bbox.south + bbox.north) / 2;
  const lonMid = (bbox.west + bbox.east) / 2;

  const latSpan = Math.min(bbox.north - bbox.south, maxSpan);
  const lonSpan = Math.min(bbox.east - bbox.west, maxSpan);

  const clamped: BoundingBox = {
    south: Number((latMid - latSpan / 2).toFixed(6)),
    north: Number((latMid + latSpan / 2).toFixed(6)),
    west: Number((lonMid - lonSpan / 2).toFixed(6)),
    east: Number((lonMid + lonSpan / 2).toFixed(6))
  };

  // Split into 2x2 tiles only when span > 0.09 deg to avoid excessive Overpass requests
  if (latSpan > 0.09 || lonSpan > 0.09) {
    return [
      { south: clamped.south, west: clamped.west, north: latMid, east: lonMid },
      { south: clamped.south, west: lonMid, north: latMid, east: clamped.east },
      { south: latMid, west: clamped.west, north: clamped.north, east: lonMid },
      { south: latMid, west: lonMid, north: clamped.north, east: clamped.east }
    ];
  }

  return [clamped];
}

export const OVERPASS_CATEGORY_GROUPS = [
  "shop",
  "amenity",
  "office",
  "craft",
  "tourism",
  "healthcare"
] as const;

export type OverpassCategoryGroup = (typeof OVERPASS_CATEGORY_GROUPS)[number];

function buildGroupFilter(group: OverpassCategoryGroup, boxStr: string): string {
  switch (group) {
    case "shop":
      return `nwr["shop"]["name"](${boxStr});`;
    case "amenity":
      return `nwr["amenity"~"restaurant|cafe|fast_food|bakery|pharmacy|clinic|hospital|dentist|doctors|veterinary|bank|car_wash|car_repair|fuel|beauty_salon|hairdresser|spa|gym|fitness_centre|school|college|hotel|guest_house|marketplace|optician|tailor"](${boxStr});`;
    case "office":
      return `nwr["office"]["name"](${boxStr});`;
    case "craft":
      return `nwr["craft"]["name"](${boxStr});`;
    case "tourism":
      return `nwr["tourism"~"hotel|guest_house|hostel|motel|resort|travel_agent"]["name"](${boxStr});`;
    case "healthcare":
      return `nwr["healthcare"]["name"](${boxStr});`;
  }
}

export function extractOverpassPhone(tags?: Record<string, string>): string | undefined {
  if (!tags) return undefined;
  return tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags.mobile;
}

async function querySingleTile(
  box: BoundingBox,
  group?: OverpassCategoryGroup
): Promise<OverpassElement[]> {
  const boxStr = `${box.south},${box.west},${box.north},${box.east}`;
  const filterBlock = group
    ? buildGroupFilter(group, boxStr)
    : OVERPASS_CATEGORY_GROUPS.map((g) => buildGroupFilter(g, boxStr)).join("\n  ");

  const query = `
[out:json][timeout:25];
(
  ${filterBlock}
);
out center tags 1000;
`.trim();

  const endpoints = Array.from(new Set([env.OVERPASS_BASE_URL, ...OVERPASS_FALLBACK_ENDPOINTS]));
  let lastError: Error | null = null;

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": env.OSM_USER_AGENT,
          Accept: "application/json"
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: controller.signal
      });

      if (response.status === 429 || response.status === 504) {
        lastError = new Error(`Overpass endpoint ${endpoint} returned HTTP ${response.status}`);
        continue;
      }

      if (!response.ok) {
        lastError = new Error(`Overpass API failed with HTTP ${response.status}`);
        continue;
      }

      const rawText = await response.text();
      if (!rawText.trim().startsWith("{")) {
        lastError = new Error(`Overpass endpoint ${endpoint} returned non-JSON response`);
        continue;
      }

      const payload = JSON.parse(rawText) as OverpassResponse;
      if (payload.remark && !payload.elements?.length) {
        lastError = new Error(`Overpass API returned remark: ${payload.remark}`);
        continue;
      }

      return payload.elements ?? [];
    } catch (err) {
      lastError = err instanceof Error ? err : new Error("Overpass request failed");
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError ?? new Error("All Overpass API endpoints failed");
}

export async function queryOverpassCategoryGroup(
  bbox: BoundingBox,
  group: OverpassCategoryGroup
): Promise<OverpassElement[]> {
  const tiles = splitBoundingBoxIfLarge(bbox);
  const seen = new Map<string, OverpassElement>();

  for (let i = 0; i < tiles.length; i += 1) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const elements = await querySingleTile(tiles[i], group);
    for (const el of elements) {
      seen.set(`${el.type}/${el.id}`, el);
    }
  }

  return Array.from(seen.values());
}

export async function queryOverpassBusinesses(bbox: BoundingBox): Promise<OverpassElement[]> {
  const tiles = splitBoundingBoxIfLarge(bbox);
  const seen = new Map<string, OverpassElement>();

  for (let i = 0; i < tiles.length; i += 1) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const elements = await querySingleTile(tiles[i]);
    for (const el of elements) {
      seen.set(`${el.type}/${el.id}`, el);
    }
  }

  return Array.from(seen.values());
}
