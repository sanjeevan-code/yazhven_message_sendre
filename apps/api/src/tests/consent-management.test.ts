import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("WhatsApp Consent Management System", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. computes consent summary metrics accurately", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", phone: "+919876543210", whatsappOptIn: true },
      { id: "b2", phone: "+919876543211", whatsappOptIn: false },
      { id: "b3", phone: "+919876543212", whatsappOptIn: true },
      { id: "b4", phone: "invalid", whatsappOptIn: false }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543212" } as never
    ]);

    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/consent/summary",
      headers: createTestAuthHeader("ADMIN")
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      totalBusinesses: 4,
      optedInBusinesses: 2,
      withoutConsent: 2,
      suppressedBusinesses: 1,
      invalidPhones: 1,
      eligibleRecipients: 1
    });
    await app.close();
  });

  it("2. enforces confirmation, skips suppressed/invalid phones, and logs CRMActivity on bulk consent", async () => {
    const app = await buildApp();

    const unconfirmed = await app.inject({
      method: "POST",
      url: "/api/v1/consent/bulk",
      headers: createTestAuthHeader("ADMIN"),
      payload: {
        businessIds: ["b1"],
        consentSource: "Website form",
        consentDate: "2026-12-06",
        confirmed: false
      }
    });
    expect(unconfirmed.statusCode).toBe(400);

    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b-ok", name: "Care Hospital", phone: "9876543210" },
      { id: "b-sup", name: "Suppressed Clinic", phone: "+919876543212" },
      { id: "b-bad", name: "No Phone Clinic", phone: "N/A" }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543212" } as never
    ]);
    const updateSpy = vi.spyOn(prisma.business, "update").mockResolvedValue({} as never);
    const crmSpy = vi.spyOn(prisma.cRMActivity, "create").mockResolvedValue({} as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/consent/bulk",
      headers: createTestAuthHeader("ADMIN"),
      payload: {
        businessIds: ["b-ok", "b-sup", "b-bad"],
        consentSource: "Inbound WhatsApp inquiry",
        consentDate: "2026-12-06",
        consentEvidence: "Ticket #441",
        confirmed: true
      }
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.updatedCount).toBe(1);
    expect(body.skippedCount).toBe(2);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(crmSpy).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("3. previews and imports CSV consent with phone normalization, suppression protection, and unmatched rejection", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "b1",
        name: "Care Hospital",
        phone: "+919876543210",
        category: "Hospital",
        whatsappOptIn: false
      },
      {
        id: "b2",
        name: "Suppressed Hospital",
        phone: "+919876543212",
        category: "Hospital",
        whatsappOptIn: false
      }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543212" } as never
    ]);
    const updateSpy = vi.spyOn(prisma.business, "update").mockResolvedValue({} as never);
    const crmSpy = vi.spyOn(prisma.cRMActivity, "create").mockResolvedValue({} as never);

    const csvText = [
      "phone,consentSource,consentDate,businessName,consentEvidence",
      "9876543210,Website form,2026-12-06,Care Hospital,Form #101",
      "+919876543212,Website form,2026-12-06,Suppressed Hospital,Form #102",
      "+919999999999,Website form,2026-12-06,Unmatched Biz,Form #103",
      "badphone,Website form,2026-12-06,Invalid Biz,Form #104"
    ].join("\n");

    const app = await buildApp();
    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/consent/csv-preview",
      headers: createTestAuthHeader("ADMIN"),
      payload: { csvText }
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = JSON.parse(previewRes.body);
    expect(preview.summary).toEqual({
      totalRows: 4,
      validMatches: 1,
      invalidOrRejected: 1,
      suppressed: 1,
      unmatched: 1
    });

    const importRes = await app.inject({
      method: "POST",
      url: "/api/v1/consent/csv-import",
      headers: createTestAuthHeader("ADMIN"),
      payload: { csvText, confirmed: true }
    });
    expect(importRes.statusCode).toBe(200);
    const imported = JSON.parse(importRes.body);
    expect(imported.importedCount).toBe(1);
    expect(imported.skippedSuppressedCount).toBe(1);
    expect(imported.unmatchedCount).toBe(1);
    expect(imported.rejectedCount).toBe(1);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(crmSpy).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
