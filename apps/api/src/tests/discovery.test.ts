import { describe, it, expect } from "vitest";
import { isCommercialBusiness, normalizeBusiness } from "../services/business-normalization.service.js";
import { detectWebsite } from "../services/website-detection.service.js";
import { calculateLeadScore } from "../services/lead-scoring.service.js";
import { deduplicateBusinesses } from "../services/deduplication.service.js";
import { parseCsvBusinesses } from "../services/csv-import.service.js";

describe("Website Detection Service", () => {
  it("detects valid dedicated business websites and normalizes protocol", () => {
    const res = detectWebsite("exampleclinic.in");
    expect(res.hasWebsite).toBe(true);
    expect(res.normalizedUrl).toBe("https://exampleclinic.in/");
  });

  it("treats social-only links as not having a dedicated website", () => {
    const res = detectWebsite("https://www.instagram.com/myshop");
    expect(res.hasWebsite).toBe(false);
    expect(res.normalizedUrl).toBe("https://www.instagram.com/myshop");
  });

  it("handles missing or invalid URLs gracefully", () => {
    expect(detectWebsite(undefined)).toEqual({ hasWebsite: false, normalizedUrl: null });
    expect(detectWebsite("not-a-domain")).toEqual({ hasWebsite: false, normalizedUrl: null });
  });
});

describe("Business Normalization & Lead Scoring", () => {
  it("normalizes E.164 phone numbers, categories, emails, and computes higher score without website", () => {
    const noSite = normalizeBusiness({
      source: "OVERPASS",
      sourceId: "node/101",
      name: "  Sri   Balaji   Bakery  ",
      categoryRaw: "bakery",
      phone: "098765 43210",
      email: "INFO@BALAJIBAKERY.IN ",
      address: "12 MG Road, Hosur",
      city: "Hosur",
      state: "Tamil Nadu",
      country: "India",
      rawPayload: {}
    });

    expect(noSite.name).toBe("Sri Balaji Bakery");
    expect(noSite.normalizedName).toBe("sri balaji bakery");
    expect(noSite.category).toBe("Cafe & Bakery");
    expect(noSite.phone).toBe("+919876543210");
    expect(noSite.email).toBe("info@balajibakery.in");
    expect(noSite.hasWebsite).toBe(false);
    expect(noSite.leadScore).toBeGreaterThanOrEqual(85);

    const withSiteScore = calculateLeadScore({
      ...noSite,
      hasWebsite: true,
      website: "https://balajibakery.in"
    });
    expect(noSite.leadScore).toBeGreaterThan(withSiteScore);
  });
});

describe("Deduplication Service", () => {
  it("removes duplicates by sourceId, phone, and normalizedName+city", () => {
    const first = normalizeBusiness({
      source: "OVERPASS",
      sourceId: "node/1",
      name: "Hosur Dental Care",
      categoryRaw: "dentist",
      phone: "+919876500001",
      city: "Hosur",
      rawPayload: {}
    });

    const dupByPhone = normalizeBusiness({
      source: "CSV_IMPORT",
      sourceId: "csv:abc",
      name: "Hosur Dental Clinic",
      categoryRaw: "dentist",
      phone: "+919876500001",
      city: "Hosur",
      rawPayload: {}
    });

    const dupByExistingNameCity = normalizeBusiness({
      source: "OVERPASS",
      sourceId: "way/99",
      name: "Apex Pharmacy",
      categoryRaw: "pharmacy",
      city: "Hosur",
      rawPayload: {}
    });

    const result = deduplicateBusinesses([first, dupByPhone, dupByExistingNameCity], [
      {
        id: "existing-1",
        source: "OPENSTREETMAP",
        sourceId: "node/555",
        normalizedName: "apex pharmacy",
        phone: null,
        city: "Hosur"
      }
    ]);

    expect(result.uniqueNew).toHaveLength(1);
    expect(result.uniqueNew[0].sourceId).toBe("node/1");
    expect(result.matchedExistingIds).toEqual(["existing-1"]);
    expect(result.duplicatesSkipped).toBe(2);
  });
});

describe("CSV Import Service", () => {
  it("parses CSV rows into RawDiscoveredBusiness records", () => {
    const csv = [
      "name,category,phone,city,state,country",
      "Kaveri Hardware,hardware,+919840011223,Hosur,Tamil Nadu,India"
    ].join("\n");

    const rows = parseCsvBusinesses(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("CSV_IMPORT");
    expect(rows[0].name).toBe("Kaveri Hardware");
    expect(rows[0].city).toBe("Hosur");
  });
});

describe("Commercial Business Filter", () => {
  it("excludes government offices, police stations, and public offices while keeping commercial businesses", () => {
    expect(
      isCommercialBusiness({
        source: "OVERPASS",
        sourceId: "node/901",
        name: "Hosur Taluk Office",
        categoryRaw: "government",
        rawPayload: { tags: { office: "government" } }
      })
    ).toBe(false);

    expect(
      isCommercialBusiness({
        source: "OVERPASS",
        sourceId: "node/902",
        name: "Town Police Station",
        categoryRaw: "police",
        rawPayload: {}
      })
    ).toBe(false);

    expect(
      isCommercialBusiness({
        source: "GOOGLE_PLACES",
        sourceId: "gp-1",
        name: "Sri Sai Motors",
        categoryRaw: "car_repair",
        rawPayload: {}
      })
    ).toBe(true);
  });
});
