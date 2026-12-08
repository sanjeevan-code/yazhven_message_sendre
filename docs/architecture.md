# LeadFlow Architecture

## Services Overview

All business discovery logic lives in `apps/api/src/services/` and is shared with `apps/worker`:

- `geocoding.service.ts`: Resolves a place name via OpenStreetMap Nominatim into coordinates and a bounding box, enforcing a 1.1s minimum interval between requests.
- `overpass.service.ts`: Queries Overpass API within a clamped bounding box across `shop`, `amenity`, `office`, `craft`, `tourism`, and `healthcare` tags.
- `osm-discovery.service.ts`: Maps Overpass elements into `RawDiscoveredBusiness` records while preserving raw OSM tags for auditing.
- `csv-import.service.ts`: Parses CSV records into `RawDiscoveredBusiness` items with deterministic `sourceId` hashes.
- `website-detection.service.ts`: Normalizes URLs and flags businesses with dedicated websites vs. social-only or missing websites.
- `lead-scoring.service.ts`: Computes a 0–100 score favoring businesses without a website that have actionable contact fields (phone, email, address).
- `business-normalization.service.ts`: Cleans names, categories, phone numbers, and emails.
- `deduplication.service.ts`: Deduplicates against both in-memory batch items and existing PostgreSQL records by `[source, sourceId]`, normalized phone, and `normalizedName + city`.
