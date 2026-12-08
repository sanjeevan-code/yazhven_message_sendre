import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { prisma } from "@leadflow/database";
import { requireAuth } from "../services/auth.service.js";
import {
  validatePublicUrl
} from "../services/website-audit.service.js";
import {
  enqueueWebsiteAudit,
  getWebsiteAuditQueueStatus
} from "../queues/website-audit.queue.js";

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10)
});

export const websiteAuditsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", requireAuth);

  app.post("/website-audits/:businessId/run", async (request, reply) => {
    const { businessId } = request.params as { businessId: string };

    const business = await prisma.business.findUnique({
      where: { id: businessId }
    });

    if (!business) {
      return reply.status(404).send({ error: "NOT_FOUND", message: "Business not found" });
    }

    if (!business.website) {
      return reply.status(400).send({ error: "NO_WEBSITE", message: "Business does not have a website URL" });
    }

    // Validate URL & SSRF rules before creating audit record
    try {
      await validatePublicUrl(business.website);
    } catch (error) {
      return reply.status(400).send({
        error: "INVALID_WEBSITE_URL",
        message: error instanceof Error ? error.message : "Invalid website URL"
      });
    }

    // Duplicate job prevention
    const existingActive = await prisma.websiteAudit.findFirst({
      where: {
        businessId,
        status: { in: ["PENDING", "PROCESSING", "RUNNING"] }
      }
    });

    if (existingActive) {
      return reply.status(200).send({ audit: existingActive, duplicatePrevented: true });
    }

    const audit = await prisma.websiteAudit.create({
      data: {
        businessId,
        url: business.website,
        status: "PENDING"
      }
    });

    const job = await enqueueWebsiteAudit({
      auditId: audit.id,
      businessId,
      url: business.website,
      businessName: business.name,
      category: business.category
    });

    const updated = await prisma.websiteAudit.update({
      where: { id: audit.id },
      data: { jobId: job.id ? String(job.id) : `audit-${audit.id}` }
    });

    return reply.status(202).send({
      audit: updated,
      jobId: updated.jobId
    });
  });

  app.get("/website-audits/queue/status", async (_request, reply) => {
    const status = await getWebsiteAuditQueueStatus();
    return reply.status(200).send(status);
  });

  app.get("/website-audits/:businessId", async (request, reply) => {
    const { businessId } = request.params as { businessId: string };

    const audit = await prisma.websiteAudit.findFirst({
      where: { businessId },
      orderBy: { createdAt: "desc" },
      include: {
        issues: { orderBy: { severity: "asc" } },
        recommendations: true
      }
    });

    return reply.status(200).send({ audit: audit ?? null });
  });

  app.get("/website-audits/:businessId/history", async (request, reply) => {
    const { businessId } = request.params as { businessId: string };
    const { page, limit } = paginationSchema.parse(request.query);
    const skip = (page - 1) * limit;

    const [audits, total] = await Promise.all([
      prisma.websiteAudit.findMany({
        where: { businessId },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit
      }),
      prisma.websiteAudit.count({ where: { businessId } })
    ]);

    return reply.status(200).send({
      audits,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  });

  app.get("/website-audits/:businessId/:auditId", async (request, reply) => {
    const { businessId, auditId } = request.params as { businessId: string; auditId: string };

    const audit = await prisma.websiteAudit.findFirst({
      where: { id: auditId, businessId },
      include: {
        issues: { orderBy: { severity: "asc" } },
        recommendations: true
      }
    });

    if (!audit) {
      return reply.status(404).send({ error: "NOT_FOUND", message: "Website audit not found" });
    }

    return reply.status(200).send({ audit });
  });
};
