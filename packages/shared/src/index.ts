import { z } from "zod";

export const DISCOVERY_QUEUE_NAME = "leadflow-discovery";
export const ENRICHMENT_QUEUE_NAME = "leadflow-enrichment";
export const AI_ANALYSIS_QUEUE_NAME = "leadflow-ai-analysis";
export const OUTREACH_DRAFT_QUEUE_NAME = "leadflow-outreach-draft";
export const FOLLOWUP_QUEUE_NAME = "leadflow-followup";
export const CAMPAIGN_SEND_QUEUE_NAME = "leadflow-campaign-send";
export const SELF_HOSTED_WA_QUEUE_NAME = "leadflow-self-hosted-wa";
export const WEBSITE_AUDIT_QUEUE_NAME = "leadflow-website-audit";
export const SMART_ENRICHMENT_QUEUE_NAME = "leadflow-smart-enrichment";

export const DiscoveryStatusSchema = z.enum([
  "PENDING",
  "GEOCODING",
  "DISCOVERING",
  "CLEANING",
  "DEDUPLICATING",
  "SCORING",
  "SAVING",
  "PAUSED",
  "COMPLETED",
  "FAILED",
  "CANCELLED"
]);

export type DiscoveryStatus = z.infer<typeof DiscoveryStatusSchema>;

export const LeadSourceTypeSchema = z.enum([
  "OPENSTREETMAP",
  "OVERPASS",
  "GOOGLE_PLACES",
  "CSV_IMPORT"
]);

export type LeadSourceType = z.infer<typeof LeadSourceTypeSchema>;

export const DiscoverySearchInputSchema = z.object({
  placeName: z
    .string()
    .trim()
    .min(2, "Place name must be at least 2 characters")
    .max(150, "Place name is too long"),
  categoryIds: z.array(z.string().min(1)).optional().default([])
});

export type DiscoverySearchInput = z.infer<typeof DiscoverySearchInputSchema>;

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface GeocodedPlace {
  placeName: string;
  displayName: string;
  city?: string;
  state?: string;
  country?: string;
  latitude: number;
  longitude: number;
  boundingBox: BoundingBox;
  osmType?: string;
  osmId?: string;
}

export interface RawDiscoveredBusiness {
  source: LeadSourceType;
  sourceId: string;
  name: string;
  categoryRaw?: string;
  phone?: string;
  email?: string;
  website?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  rawPayload: Record<string, unknown>;
}

export interface NormalizedBusiness {
  source: LeadSourceType;
  sourceId: string;
  name: string;
  normalizedName: string;
  category: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  hasWebsite: boolean;
  leadScore: number;
  rawPayload: Record<string, unknown>;
}

export interface DiscoveryJobPayload {
  searchId: string;
  placeName: string;
  categoryIds?: string[];
  categoryNames?: string[];
}

export interface DiscoveryProgressEvent {
  stage: DiscoveryStatus;
  progress: number;
  message: string;
  totalFound?: number;
  newSaved?: number;
  duplicatesSkipped?: number;
}
