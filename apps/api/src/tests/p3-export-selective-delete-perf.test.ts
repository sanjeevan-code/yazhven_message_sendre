import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("P3 – Business Export, Selective Deletion & DB Pagination", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. exports filtered businesses as escaped CSV and JSON without exposing secrets", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        name: 'Care, "Apex" Hospital',
        phone: "+919876543210",
        email: "info@care.in",
        website: "https://care.in",
        address: "12 MG Road",
        city: "Hosur",
        state: "TN",
        country: "India",
        category: "Hospital",
        leadScore: 82,
        dataQualityScore: 95,
        pipelineStage: "QUALIFIED",
        whatsappOptIn: true,
        source: "GOOGLE_PLACES"
      }
    ] as never);
    vi.spyOn(prisma.activityLog, "create").mockResolvedValue({} as never);

    const app = await buildApp();

    const unauth = await app.inject({ method: "GET", url: "/api/v1/admin/export?format=csv" });
    expect(unauth.statusCode).toBe(401);

    const csvRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/export?format=csv&category=Hospital&minLeadScore=60",
      headers: createTestAuthHeader("USER")
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.body).toContain('"Care, ""Apex"" Hospital"');
    expect(csvRes.body).toContain("+919876543210");

    const jsonRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/export?format=json",
      headers: createTestAuthHeader("USER")
    });
    expect(jsonRes.statusCode).toBe(200);
    const jsonBody = JSON.parse(jsonRes.body);
    expect(jsonBody.count).toBe(1);
    expect(jsonBody.businesses[0].password).toBeUndefined();
    await app.close();
  });

  it("2. enforces ADMIN role and confirmation for selective deletion", async () => {
    const app = await buildApp();

    const userForbidden = await app.inject({
      method: "POST",
      url: "/api/v1/admin/selective-delete",
      headers: createTestAuthHeader("USER"),
      payload: { target: "by_category", category: "Hospital", confirmed: true }
    });
    expect(userForbidden.statusCode).toBe(403);

    const unconfirmed = await app.inject({
      method: "POST",
      url: "/api/v1/admin/selective-delete",
      headers: createTestAuthHeader("ADMIN"),
      payload: { target: "by_category", category: "Hospital", confirmed: false }
    });
    expect(unconfirmed.statusCode).toBe(400);

    vi.spyOn(prisma.business, "count").mockResolvedValue(4);
    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/selective-delete/preview",
      headers: createTestAuthHeader("ADMIN"),
      payload: { target: "by_category", category: "Hospital" }
    });
    expect(previewRes.statusCode).toBe(200);
    expect(JSON.parse(previewRes.body).affectedCount).toBe(4);

    vi.spyOn(prisma, "$transaction").mockImplementation((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => {
      const tx = {
        business: {
          findMany: vi.fn().mockResolvedValue([{ id: "b1" }, { id: "b2" }]),
          deleteMany: vi.fn().mockResolvedValue({ count: 2 })
        },
        cRMActivity: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
        followUpTask: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        outreachDraft: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        message: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        campaignLead: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
        discoveryResult: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
        rawDiscoveryRecord: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
        leadSource: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
        businessContact: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) }
      };
      return fn(tx);
    }) as never);
    const logSpy = vi.spyOn(prisma.activityLog, "create").mockResolvedValue({} as never);

    const delRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/selective-delete",
      headers: createTestAuthHeader("ADMIN"),
      payload: { target: "by_category", category: "Hospital", confirmed: true }
    });
    expect(delRes.statusCode).toBe(200);
    expect(JSON.parse(delRes.body).deletedCount).toBe(2);
    expect(logSpy).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("3. uses database-level pagination in GET /api/v1/consent/businesses", async () => {
    const findManySpy = vi.spyOn(prisma.business, "findMany")
      .mockResolvedValueOnce([{ id: "b1", name: "H1", phone: "+919876543210", whatsappOptIn: true }] as never)
      .mockResolvedValueOnce([{ category: "Hospital" }] as never);
    vi.spyOn(prisma.business, "count").mockResolvedValue(45);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([]);

    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/consent/businesses?consentStatus=opted_in&page=2&limit=10",
      headers: createTestAuthHeader("USER")
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.pagination).toEqual({ page: 2, limit: 10, total: 45, totalPages: 5 });
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10
      })
    );
    await app.close();
  });
});
