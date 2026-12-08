import type { GeocodedPlace, RawDiscoveredBusiness } from "@leadflow/shared";
import { queryOverpassBusinesses, type OverpassElement } from "./overpass.service.js";
import { isCommercialBusiness } from "./business-normalization.service.js";

function extractCategory(tags: Record<string, string>): string | undefined {
  return (
    tags.shop ||
    tags.amenity ||
    tags.office ||
    tags.craft ||
    tags.healthcare ||
    tags.tourism ||
    undefined
  );
}

function buildAddress(tags: Record<string, string>): string | undefined {
  if (tags["addr:full"]) {
    return tags["addr:full"];
  }

  const parts = [
    tags["addr:housenumber"],
    tags["addr:street"],
    tags["addr:suburb"] || tags["addr:neighbourhood"],
    tags["addr:city"] || tags["addr:town"] || tags["addr:village"],
    tags["addr:postcode"]
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(", ") : undefined;
}

function mapElementToBusiness(
  element: OverpassElement,
  place: GeocodedPlace
): RawDiscoveredBusiness | null {
  const tags = element.tags;
  if (!tags || !tags.name || !tags.name.trim()) {
    return null;
  }

  const latitude = element.lat ?? element.center?.lat;
  const longitude = element.lon ?? element.center?.lon;

  return {
    source: "OVERPASS",
    sourceId: `${element.type}/${element.id}`,
    name: tags.name.trim(),
    categoryRaw: extractCategory(tags),
    phone: tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags.mobile,
    email: tags.email || tags["contact:email"],
    website: tags.website || tags["contact:website"] || tags.url || tags["contact:url"],
    address: buildAddress(tags),
    city: tags["addr:city"] || tags["addr:town"] || tags["addr:village"] || place.city,
    state: tags["addr:state"] || place.state,
    country: tags["addr:country"] || place.country,
    latitude,
    longitude,
    rawPayload: {
      osmType: element.type,
      osmId: element.id,
      tags
    }
  };
}

export async function discoverOsmBusinesses(place: GeocodedPlace): Promise<RawDiscoveredBusiness[]> {
  const elements = await queryOverpassBusinesses(place.boundingBox);
  const discovered: RawDiscoveredBusiness[] = [];

  for (const element of elements) {
    const mapped = mapElementToBusiness(element, place);
    if (mapped && isCommercialBusiness(mapped)) {
      discovered.push(mapped);
    }
  }

  return discovered;
}
