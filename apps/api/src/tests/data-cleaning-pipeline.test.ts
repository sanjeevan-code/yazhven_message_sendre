import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { cleanAndValidateBusiness } from "../services/data-cleaning.service.js";
import { detectDuplicatesWithConfidence } from "../services/deduplication.service.js";
import { runCleaningPipeline } from "../services/cleaning-pipeline.service.js";

describe("Automatic Data Cleaning Pipeline", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. cleans business name, phone, address, website (strips tracking params), and email", () => {
    const res = cleanAndValidateBusiness({
      source: "GOOGLE_PLACES",
      sourceId: "gp-1",
      name: "  Apex   “Care”  Hospital |  ",
      categoryRaw: "hospital",
      phone: "(98765) 43210",
      email: "  INFO@ApexCare.COM ",
      website: "apexcare.in/?utm_source=gmaps&fbclid=123&page=home",
      address: "  12, , MG   Road ,  Hosur  ",
      latitude: 12.7409,
      longitude: 77.8253,
      rawPayload: {}
    });

    expect(res.originalName).toBe("  Apex   “Care”  Hospital |  ");
    expect(res.normalized.name).toBe('Apex "Care" Hospital');
    expect(res.normalized.phone).toBe("+919876543210");
    expect(res.normalized.email).toBe("info@apexcare.com");
    expect(res.normalized.website).toBe("https://apexcare.in/?page=home");
    expect(res.originalAddress).toBe("  12, , MG   Road ,  Hosur  ");
    expect(res.normalized.address).toBe("12, MG Road, Hosur");
    expect(res.cleaningStatus).toBe("CLEAN_VALID");
    expect(res.dataQualityScore).toBe(100);
    expect(res.validationErrors).toEqual([]);
  });

  it("2. flags invalid names, malformed phones/emails/websites, and keeps quality score separate from leadScore", () => {
    const invalidName = cleanAndValidateBusiness({
      source: "OVERPASS",
      sourceId: "node/1",
      name: "N/A",
      rawPayload: {}
    });
    expect(invalidName.cleaningStatus).toBe("INVALID");
    expect(invalidName.validationErrors).toContain("Missing or invalid business name");

    const badFields = cleanAndValidateBusiness({
      source: "OVERPASS",
      sourceId: "node/2",
      name: "Sunrise Clinic",
      phone: "123",
      email: "not-an-email",
      website: "http://localhost",
      latitude: 12.74,
      longitude: 77.82,
      rawPayload: {}
    });
    expect(badFields.cleaningStatus).toBe("NEEDS_REVIEW");
    expect(badFields.normalized.phone).toBeNull();
    expect(badFields.normalized.email).toBeNull();
    expect(badFields.normalized.website).toBeNull();
    expect(badFields.validationErrors.length).toBeGreaterThanOrEqual(2);
    expect(badFields.dataQualityScore).toBeLessThan(badFields.normalized.leadScore);
  });

  it("3. detects duplicates across signals, flags uncertain matches, and preserves separate branches", () => {
    const existing = [
      {
        id: "biz-1",
        source: "GOOGLE_PLACES",
        sourceId: "gp-100",
        normalizedName: "apollo pharmacy",
        phone: "+919876543210",
        city: "Hosur",
        website: "https://apollopharmacy.in/",
        address: "10 Main Road",
        latitude: 12.7409,
        longitude: 77.8253,
        dataQualityScore: 85
      }
    ];

    const dupByPhone = cleanAndValidateBusiness({
      source: "OVERPASS",
      sourceId: "node/50",
      name: "Apollo Pharmacy",
      phone: "9876543210",
      latitude: 12.741,
      longitude: 77.8254,
      rawPayload: {}
    });

    const separateBranch = cleanAndValidateBusiness({
      source: "OVERPASS",
      sourceId: "node/51",
      name: "Apollo Pharmacy",
      phone: "+919876500001",
      address: "99 Outer Ring Road",
      latitude: 12.9,
      longitude: 77.9,
      rawPayload: {}
    });

    const uncertainNearby = cleanAndValidateBusiness({
      source: "OVERPASS",
      sourceId: "node/52",
      name: "Apollo Pharmacy Center",
      phone: "+919876500002",
      latitude: 12.7411,
      longitude: 77.8255,
      rawPayload: {}
    });

    const result = detectDuplicatesWithConfidence(
      [dupByPhone, separateBranch, uncertainNearby],
      existing
    );

    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].matchedBusinessId).toBe("biz-1");
    expect(result.uniqueNew).toHaveLength(1);
    expect(result.uniqueNew[0].record.raw.sourceId).toBe("node/51");
    expect(result.needsReview).toHaveLength(1);
    expect(result.needsReview[0].record.raw.sourceId).toBe("node/52");
  });

  it("4. runs idempotently, preserves multiple LeadSources, and never modifies whatsappOptIn", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "existing-1",
        source: "GOOGLE_PLACES",
        sourceId: "gp-1",
        normalizedName: "care hospital",
        phone: "+919876543210",
        city: "Hosur",
        website: null,
        address: "12 MG Road",
        latitude: 12.74,
        longitude: 77.82,
        dataQualityScore: 70
      }
    ] as never);

    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({
      id: "existing-1",
      phone: "+919876543210",
      email: null,
      website: null,
      address: "12 MG Road",
      dataQualityScore: 70
    } as never);

    const rawUpsertSpy = vi.spyOn(prisma.rawDiscoveryRecord, "upsert").mockResolvedValue({} as never);
    const leadSourceSpy = vi.spyOn(prisma.leadSource, "upsert").mockResolvedValue({} as never);
    const bizUpdateSpy = vi.spyOn(prisma.business, "update").mockResolvedValue({} as never);

    const summary = await runCleaningPipeline(
      [
        {
          source: "OVERPASS",
          sourceId: "node/99",
          name: "Care Hospital",
          phone: "9876543210",
          email: "care@hospital.in",
          address: "12 MG Road",
          latitude: 12.74,
          longitude: 77.82,
          rawPayload: { osmId: 99 }
        }
      ],
      "search-1"
    );

    expect(summary.duplicatesCount).toBe(1);
    expect(summary.newSavedCount).toBe(0);
    expect(rawUpsertSpy).toHaveBeenCalledTimes(1);
    expect(leadSourceSpy).toHaveBeenCalledTimes(1);
    if (bizUpdateSpy.mock.calls.length > 0) {
      const updateData = bizUpdateSpy.mock.calls[0][0].data as Record<string, unknown>;
      expect(updateData.whatsappOptIn).toBeUndefined();
    }
  });
});
