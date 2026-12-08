import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { prisma } from "@leadflow/database";
import { requireAuth } from "../services/auth.service.js";
import { identifyMissingFields } from "../services/smart-enrichment.service.js";
import { enqueueSmartEnrichment } from "../queues/smart-enrichment.queue.js";

const bulkSchema = z.object({
  businessIds: z.array(z.string().min(1)).min(1).max(50)
});

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10)
});

export const enrichmentRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", requireAuth);

  app.post("/enrichment/:businessId/run", async (request, reply) => {
    const { businessId } = request.params as { businessId: string };
    const business = await prisma.business.findUnique({ where: { id: businessId } });
    if (!business) {
      return reply.status(404).send({ error: "NOT_FOUND", message: "Business not found" });
    }

    const existingActive = await prisma.leadEnrichmentJob.findFirst({
      where: { businessId, status: { in: ["PENDING", "PROCESSING"] } }
    });
    if (existingActive) {
      return reply.status(200).send({ job: existingActive, duplicatePrevented: true });
    }

    const missingFields = identifyMissingFields(business);
    const jobRecord = await prisma.leadEnrichmentJob.create({
      data: {
        businessId,
        status: "PENDING",
        missingFields
      }
    });

    const bullJob = await enqueueSmartEnrichment({
      enrichmentJobId: jobRecord.id,
      businessId
    });

    const updated = await prisma.leadEnrichmentJob.update({
      where: { id: jobRecord.id },
      data: { jobId: bullJob.id ? String(bullJob.id) : `enrich-${jobRecord.id}` }
    });

    return reply.status(202).send({ job: updated });
  });

  app.post("/enrichment/bulk", async (request, reply) => {
    const { businessIds } = bulkSchema.parse(request.body);
    const enqueued: string[] = [];

    for (const businessId of businessIds) {
      const existingActive = await prisma.leadEnrichmentJob.findFirst({
        where: { businessId, status: { in: ["PENDING", "PROCESSING"] } }
      });
      if (existingActive) continue;

      const business = await prisma.business.findUnique({ where: { id: businessId } });
      if (!business) continue;

      const jobRecord = await prisma.leadEnrichmentJob.create({
        data: {
          businessId,
          status: "PENDING",
          missingFields: identifyMissingFields(business)
        }
      });

      await enqueueSmartEnrichment({ enrichmentJobId: jobRecord.id, businessId });
      enqueued.push(jobRecord.id);
    }

    return reply.status(202).send({ enqueuedCount: enqueued.length, jobIds: enqueued });
  });

  app.get("/enrichment/:businessId", async (request, reply) => {
    const { businessId } = request.params as { businessId: string };
    const [latestJob, suggestions] = await Promise.all([
      prisma.leadEnrichmentJob.findFirst({
        where: { businessId },
        orderBy: { createdAt: "desc" }
      }),
      prisma.leadEnrichmentSuggestion.findMany({
        where: { businessId },
        orderBy: { createdAt: "desc" },
        take: 25
      })
    ]);

    return reply.status(200).send({ job: latestJob ?? null, suggestions });
  });

  app.get("/enrichment/:businessId/history", async (request, reply) => {
    const { businessId } = request.params as { businessId: string };
    const { page, limit } = paginationSchema.parse(request.query);
    const skip = (page - 1) * limit;

    const [jobs, total] = await Promise.all([
      prisma.leadEnrichmentJob.findMany({
        where: { businessId },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit
      }),
      prisma.leadEnrichmentJob.count({ where: { businessId } })
    ]);

    return reply.status(200).send({
      jobs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    });
  });

  app.post("/enrichment/suggestions/:suggestionId/approve", async (request, reply) => {
    const { suggestionId } = request.params as { suggestionId: string };
    const suggestion = await prisma.leadEnrichmentSuggestion.findUnique({
      where: { id: suggestionId }
    });
    if (!suggestion) {
      return reply.status(404).send({ error: "NOT_FOUND", message: "Suggestion not found" });
    }

    const allowedFields = new Set(["phone", "email", "website", "address", "category"]);
    if (allowedFields.has(suggestion.fieldName)) {
      await prisma.business.update({
        where: { id: suggestion.businessId },
        data: {
          [suggestion.fieldName]: suggestion.suggestedValue,
          ...(suggestion.fieldName === "website" ? { hasWebsite: true } : {})
        }
      });
    }

    const updated = await prisma.leadEnrichmentSuggestion.update({
      where: { id: suggestionId },
      data: {
        status: "APPROVED",
        reviewedBy: (request as { authUser?: { id?: string } }).authUser?.id ?? "reviewer",
        reviewedAt: new Date()
      }
    });

    return reply.status(200).send({ suggestion: updated });
  });

  app.post("/enrichment/suggestions/:suggestionId/reject", async (request, reply) => {
    const { suggestionId } = request.params as { suggestionId: string };
    const suggestion = await prisma.leadEnrichmentSuggestion.findUnique({
      where: { id: suggestionId }
    });
    if (!suggestion) {
      return reply.status(404).send({ error: "NOT_FOUND", message: "Suggestion not found" });
    }

    const updated = await prisma.leadEnrichmentSuggestion.update({
      where: { id: suggestionId },
      data: {
        status: "REJECTED",
        reviewedBy: (request as { authUser?: { id?: string } }).authUser?.id ?? "reviewer",
        reviewedAt: new Date()
      }
    });

    return reply.status(200).send({ suggestion: updated });
  });
};
