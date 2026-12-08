import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { DiscoverySearchInputSchema } from "@leadflow/shared";
import { z } from "zod";
import { discoveryQueue } from "../lib/queue.js";
import { AppError } from "../lib/error-handler.js";
import { parseCsvBusinesses } from "../services/csv-import.service.js";
import { runCleaningPipeline } from "../services/cleaning-pipeline.service.js";
import { cleanAndValidateBusiness } from "../services/data-cleaning.service.js";

const CsvImportBodySchema = z.object({
  csvContent: z.string().min(10, "CSV content is required")
});

const ReviewRawRecordSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"])
});

const DiscoveryResultsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  category: z.string().trim().optional().default(""),
  minLeadScore: z.coerce.number().int().min(0).max(100).default(0),
  minQualityScore: z.coerce.number().int().min(0).max(100).default(0),
  websiteStatus: z.enum(["all", "has_website", "no_website"]).default("all"),
  sortBy: z.enum(["leadScore", "dataQualityScore", "name"]).default("leadScore"),
  sortOrder: z.enum(["asc", "desc"]).default("desc")
});

export async function discoveryRoutes(app: FastifyInstance): Promise<void> {
  app.post("/discovery/search", async (request, reply) => {
    const body = DiscoverySearchInputSchema.parse(request.body);
    const normalizedPlace = body.placeName.trim().toLowerCase();
    const selectedCategoryIds = body.categoryIds ?? [];

    let selectedCategories: Array<{ id: string; name: string }> = [];
    if (selectedCategoryIds.length > 0) {
      selectedCategories = await prisma.businessCategory.findMany({
        where: { id: { in: selectedCategoryIds } },
        select: { id: true, name: true }
      });
    }

    // Cache repeated geographical searches within the last 24 hours (only when no category filter is set)
    if (selectedCategories.length === 0) {
      const cacheCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const cachedSearch = await prisma.discoverySearch.findFirst({
        where: {
          normalizedPlace,
          status: "COMPLETED",
          completedAt: { gte: cacheCutoff }
        },
        orderBy: { completedAt: "desc" }
      });

      if (cachedSearch) {
        return reply.status(200).send({
          search: cachedSearch,
          cached: true,
          message: "Returned recent cached discovery results for this location."
        });
      }
    }

    // Prevent duplicate concurrent jobs for the same place
    const activeSearch = await prisma.discoverySearch.findFirst({
      where: {
        normalizedPlace,
        status: {
          in: ["PENDING", "GEOCODING", "DISCOVERING", "CLEANING", "DEDUPLICATING", "SCORING", "SAVING"]
        }
      },
      orderBy: { createdAt: "desc" }
    });

    if (activeSearch) {
      return reply.status(200).send({
        search: activeSearch,
        cached: false,
        message: "Discovery is already running for this location."
      });
    }

    const search = await prisma.discoverySearch.create({
      data: {
        placeName: body.placeName.trim(),
        normalizedPlace,
        status: "PENDING",
        progress: 5,
        stageMessage: "Pending background discovery"
      }
    });

    const job = await discoveryQueue.add(
      "discover-place",
      {
        searchId: search.id,
        placeName: search.placeName,
        categoryIds: selectedCategories.map((c) => c.id),
        categoryNames: selectedCategories.map((c) => c.name)
      },
      {
        jobId: search.id
      }
    );

    const updated = await prisma.discoverySearch.update({
      where: { id: search.id },
      data: { jobId: job.id ? String(job.id) : search.id }
    });

    await prisma.activityLog.create({
      data: {
        action: "DISCOVERY_QUEUED",
        entity: "DiscoverySearch",
        entityId: search.id,
        metadata: { placeName: search.placeName }
      }
    });

    return reply.status(202).send({
      search: updated,
      cached: false,
      message: "Discovery job queued."
    });
  });

  app.get("/discovery/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = DiscoveryResultsQuerySchema.parse(request.query ?? {});

    const search = await prisma.discoverySearch.findUnique({
      where: { id },
      include: {
        jobs: {
          orderBy: { createdAt: "asc" }
        },
        results: {
          orderBy: { createdAt: "desc" },
          include: {
            business: true
          }
        }
      }
    });

    if (!search) {
      throw new AppError("Discovery search not found", 404, "NOT_FOUND");
    }

    const businesses = search.results.map((r) => r.business);
    const bizWhere: Record<string, unknown> = {
      results: { some: { searchId: id } },
      leadScore: { gte: query.minLeadScore },
      dataQualityScore: { gte: query.minQualityScore }
    };
    if (query.category) {
      bizWhere.category = query.category;
    }
    if (query.websiteStatus === "has_website") {
      bizWhere.hasWebsite = true;
    } else if (query.websiteStatus === "no_website") {
      bizWhere.hasWebsite = false;
    }

    const skip = (query.page - 1) * query.limit;
    const [pagedBusinesses, filteredTotal] = await Promise.all([
      prisma.business.findMany({
        where: bizWhere as never,
        orderBy: { [query.sortBy]: query.sortOrder },
        skip,
        take: query.limit
      }),
      prisma.business.count({ where: bizWhere as never })
    ]);
    const totalPages = Math.max(1, Math.ceil(filteredTotal / query.limit));
    const categoryCounts = new Map<string, number>();
    let withWebsite = 0;
    let withoutWebsite = 0;
    let withPhone = 0;
    let withEmail = 0;
    let qualifiedLeads = 0;

    for (const biz of businesses) {
      if (biz.hasWebsite) withWebsite += 1;
      else withoutWebsite += 1;
      if (biz.phone) withPhone += 1;
      if (biz.email) withEmail += 1;
      if (biz.qualifiedLead) qualifiedLeads += 1;
      categoryCounts.set(biz.category, (categoryCounts.get(biz.category) ?? 0) + 1);
    }

    const failedTasks = search.jobs.filter((j) => j.status === "FAILED").length;
    const categoriesBeingProcessed = search.jobs
      .filter((j) => j.status === "DISCOVERING" || j.status === "PENDING")
      .map((j) => j.connector);

    const categories = Array.from(categoryCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    const rawRecords = await prisma.rawDiscoveryRecord.findMany({
      where: { searchId: id },
      orderBy: { createdAt: "desc" },
      take: 200
    });

    const cleaningSummary = {
      totalRaw: rawRecords.length,
      cleanValid: rawRecords.filter((r) => r.cleaningStatus === "CLEAN_VALID").length,
      validIncomplete: rawRecords.filter((r) => r.cleaningStatus === "VALID_INCOMPLETE").length,
      duplicates: rawRecords.filter((r) => r.cleaningStatus === "DUPLICATE").length,
      invalid: rawRecords.filter((r) => r.cleaningStatus === "INVALID").length,
      needsReview: rawRecords.filter((r) => r.cleaningStatus === "NEEDS_REVIEW").length,
      readyToSave: rawRecords.filter(
        (r) => r.cleaningStatus === "CLEAN_VALID" || r.cleaningStatus === "VALID_INCOMPLETE"
      ).length,
      qualityDistribution: {
        high: rawRecords.filter((r) => r.dataQualityScore >= 75).length,
        medium: rawRecords.filter(
          (r) => r.dataQualityScore >= 45 && r.dataQualityScore < 75
        ).length,
        low: rawRecords.filter((r) => r.dataQualityScore < 45).length
      }
    };

    return reply.status(200).send({
      search,
      jobs: search.jobs,
      businesses: pagedBusinesses,
      pagination: {
        items: pagedBusinesses,
        total: filteredTotal,
        page: query.page,
        limit: query.limit,
        totalPages
      },
      cleaningSummary,
      rawRecords,
      summary: {
        totalBusinesses: businesses.length,
        withWebsite,
        withoutWebsite,
        withPhone,
        withEmail,
        qualifiedLeads,
        failedTasks,
        categoriesBeingProcessed,
        categories
      },
      sourceCoverage:
        "OpenStreetMap Nominatim & Overpass API (public community-mapped data; does not cover every business in an area)."
    });
  });

  app.post("/discovery/raw/:rawId/review", async (request, reply) => {
    const { rawId } = request.params as { rawId: string };
    const { action } = ReviewRawRecordSchema.parse(request.body);

    const rawRecord = await prisma.rawDiscoveryRecord.findUnique({ where: { id: rawId } });
    if (!rawRecord) {
      throw new AppError("Raw discovery record not found", 404, "NOT_FOUND");
    }

    if (action === "REJECT") {
      const updated = await prisma.rawDiscoveryRecord.update({
        where: { id: rawId },
        data: { cleaningStatus: "INVALID", cleanedAt: new Date() }
      });
      return reply.status(200).send({ rawRecord: updated });
    }

    const cleaned = cleanAndValidateBusiness({
      source: rawRecord.source,
      sourceId: rawRecord.sourceId,
      name: rawRecord.rawName,
      phone: rawRecord.rawPhone ?? undefined,
      email: rawRecord.rawEmail ?? undefined,
      website: rawRecord.rawWebsite ?? undefined,
      address: rawRecord.rawAddress ?? undefined,
      rawPayload: (rawRecord.rawPayload ?? {}) as Record<string, unknown>
    });

    const biz = cleaned.normalized;
    const categorySlug = biz.category.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const categoryRecord = await prisma.businessCategory.upsert({
      where: { slug: categorySlug },
      update: {},
      create: { name: biz.category, slug: categorySlug }
    });

    const persisted = await prisma.business.upsert({
      where: { source_sourceId: { source: biz.source, sourceId: biz.sourceId } },
      update: {
        name: biz.name,
        normalizedName: biz.normalizedName,
        category: biz.category,
        categoryId: categoryRecord.id,
        phone: biz.phone,
        email: biz.email,
        website: biz.website,
        address: biz.address,
        dataQualityScore: cleaned.dataQualityScore,
        cleaningStatus: "CLEAN_VALID",
        cleanedAt: new Date()
      },
      create: {
        name: biz.name,
        normalizedName: biz.normalizedName,
        category: biz.category,
        categoryId: categoryRecord.id,
        phone: biz.phone,
        email: biz.email,
        website: biz.website,
        address: biz.address,
        source: biz.source,
        sourceId: biz.sourceId,
        hasWebsite: biz.hasWebsite,
        leadScore: biz.leadScore,
        qualifiedLead: !biz.hasWebsite || biz.leadScore >= 60,
        dataQualityScore: cleaned.dataQualityScore,
        cleaningStatus: "CLEAN_VALID",
        cleanedAt: new Date(),
        originalName: cleaned.originalName,
        originalAddress: cleaned.originalAddress
      }
    });

    const updatedRaw = await prisma.rawDiscoveryRecord.update({
      where: { id: rawId },
      data: {
        businessId: persisted.id,
        cleaningStatus: "CLEAN_VALID",
        cleanedAt: new Date()
      }
    });

    return reply.status(200).send({ rawRecord: updatedRaw, business: persisted });
  });

  app.post("/discovery/:id/pause", async (request, reply) => {
    const { id } = request.params as { id: string };
    const search = await prisma.discoverySearch.findUnique({ where: { id } });
    if (!search) {
      throw new AppError("Discovery search not found", 404, "NOT_FOUND");
    }
    if (["COMPLETED", "FAILED", "CANCELLED"].includes(search.status)) {
      return reply.status(200).send({ search });
    }
    const updated = await prisma.discoverySearch.update({
      where: { id },
      data: { status: "PAUSED", stageMessage: "Paused by user" }
    });
    return reply.status(200).send({ search: updated });
  });

  app.post("/discovery/:id/resume", async (request, reply) => {
    const { id } = request.params as { id: string };
    const search = await prisma.discoverySearch.findUnique({ where: { id } });
    if (!search) {
      throw new AppError("Discovery search not found", 404, "NOT_FOUND");
    }
    if (search.status !== "PAUSED") {
      return reply.status(200).send({ search });
    }
    const updated = await prisma.discoverySearch.update({
      where: { id },
      data: { status: "DISCOVERING", stageMessage: "Resuming discovery..." }
    });
    await discoveryQueue.add(
      "discover-place",
      { searchId: updated.id, placeName: updated.placeName },
      { jobId: `${updated.id}-resume-${Date.now()}` }
    );
    return reply.status(200).send({ search: updated });
  });

  app.post("/discovery/:id/cancel", async (request, reply) => {
    const { id } = request.params as { id: string };
    const search = await prisma.discoverySearch.findUnique({ where: { id } });
    if (!search) {
      throw new AppError("Discovery search not found", 404, "NOT_FOUND");
    }

    if (search.status === "COMPLETED" || search.status === "FAILED" || search.status === "CANCELLED") {
      return reply.status(200).send({ search });
    }

    const updated = await prisma.discoverySearch.update({
      where: { id },
      data: {
        status: "CANCELLED",
        stageMessage: "Cancelled by user"
      }
    });

    return reply.status(200).send({ search: updated });
  });

  app.post("/discovery/import-csv", async (request, reply) => {
    const { csvContent } = CsvImportBodySchema.parse(request.body);
    const rawRows = parseCsvBusinesses(csvContent);

    if (rawRows.length === 0) {
      throw new AppError("No valid business rows found in CSV", 400, "EMPTY_CSV");
    }

    const result = await runCleaningPipeline(rawRows);

    return reply.status(201).send({
      imported: result.newSavedCount,
      duplicatesSkipped: result.duplicatesCount,
      invalidSkipped: result.invalidCount,
      needsReviewCount: result.needsReviewCount,
      totalParsed: rawRows.length
    });
  });
}
