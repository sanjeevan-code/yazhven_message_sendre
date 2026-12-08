import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { discoveryQueue } from "../lib/queue.js";

describe("P2 – Category Quality Score, Discovery Category Selection & Pagination", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. returns averageDataQualityScore from GET /api/v1/categories and handles null/empty safely", async () => {
    vi.spyOn(prisma.business, "groupBy")
      .mockResolvedValueOnce([
        {
          category: "Hospital",
          _count: { id: 10 },
          _avg: { leadScore: 70, dataQualityScore: 86.4 }
        } as never,
        {
          category: "Empty Avg",
          _count: { id: 0 },
          _avg: { leadScore: null, dataQualityScore: null }
        } as never
      ])
      .mockResolvedValueOnce([{ category: "Hospital", _count: { id: 5 } } as never]);

    vi.spyOn(prisma.businessCategory, "findMany").mockResolvedValue([
      { id: "cat-1", name: "Hospital", slug: "hospital" } as never,
      { id: "cat-2", name: "Empty Avg", slug: "empty-avg" } as never
    ]);
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([]);

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/categories" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.categories[0].averageDataQualityScore).toBe(86);
    expect(body.categories[0].averageLeadScore).toBe(70);
    expect(body.categories[1].averageDataQualityScore).toBe(0);
    await app.close();
  });

  it("2. passes selected categoryIds and categoryNames through POST /api/v1/discovery/search", async () => {
    vi.spyOn(prisma.businessCategory, "findMany").mockResolvedValue([
      { id: "cat-hosp", name: "Hospital" } as never
    ]);
    vi.spyOn(prisma.discoverySearch, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.discoverySearch, "create").mockResolvedValue({
      id: "search-1",
      placeName: "Hosur",
      normalizedPlace: "hosur",
      status: "PENDING"
    } as never);
    vi.spyOn(prisma.discoverySearch, "update").mockResolvedValue({
      id: "search-1",
      placeName: "Hosur",
      status: "PENDING"
    } as never);
    vi.spyOn(prisma.activityLog, "create").mockResolvedValue({} as never);
    const queueSpy = vi.spyOn(discoveryQueue, "add").mockResolvedValue({ id: "job-1" } as never);

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/discovery/search",
      payload: { placeName: "Hosur", categoryIds: ["cat-hosp"] }
    });

    expect(res.statusCode).toBe(202);
    expect(queueSpy).toHaveBeenCalledWith(
      "discover-place",
      expect.objectContaining({
        searchId: "search-1",
        placeName: "Hosur",
        categoryIds: ["cat-hosp"],
        categoryNames: ["Hospital"]
      }),
      expect.any(Object)
    );
    await app.close();
  });

  it("3. paginates and filters GET /api/v1/search-history and GET /api/v1/discovery/:id", async () => {
    vi.spyOn(prisma.discoverySearch, "findMany").mockResolvedValue([
      { id: "s1", placeName: "Hosur", status: "COMPLETED" } as never
    ]);
    vi.spyOn(prisma.discoverySearch, "count").mockResolvedValue(25);

    const app = await buildApp();
    const histRes = await app.inject({
      method: "GET",
      url: "/api/v1/search-history?page=2&limit=10&location=Hosur&status=COMPLETED"
    });
    expect(histRes.statusCode).toBe(200);
    const histBody = JSON.parse(histRes.body);
    expect(histBody.total).toBe(25);
    expect(histBody.page).toBe(2);
    expect(histBody.limit).toBe(10);
    expect(histBody.totalPages).toBe(3);

    vi.spyOn(prisma.discoverySearch, "findUnique").mockResolvedValue({
      id: "s1",
      placeName: "Hosur",
      status: "COMPLETED",
      jobs: [],
      results: []
    } as never);
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", name: "Care Hospital", leadScore: 80, dataQualityScore: 90 } as never
    ]);
    vi.spyOn(prisma.business, "count").mockResolvedValue(12);
    vi.spyOn(prisma.rawDiscoveryRecord, "findMany").mockResolvedValue([]);

    const discRes = await app.inject({
      method: "GET",
      url: "/api/v1/discovery/s1?page=1&limit=5&category=Hospital&minLeadScore=60&minQualityScore=70&websiteStatus=no_website"
    });
    expect(discRes.statusCode).toBe(200);
    const discBody = JSON.parse(discRes.body);
    expect(discBody.pagination.total).toBe(12);
    expect(discBody.pagination.totalPages).toBe(3);
    expect(discBody.businesses).toHaveLength(1);
    await app.close();
  });
});
