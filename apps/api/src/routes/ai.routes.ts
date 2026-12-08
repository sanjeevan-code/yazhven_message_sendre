import type { FastifyInstance, FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import { LLMService } from "../services/llm/llm.service.js";
import { LocalLLMProvider } from "../services/llm/local.provider.js";

const AnalyzeLeadBodySchema = z.object({
  businessId: z.string().optional(),
  businessName: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(1000).optional(),
  hasWebsite: z.boolean().optional(),
  website: z.string().nullable().optional()
});

const GenerateOutreachBodySchema = z.object({
  businessId: z.string().optional(),
  businessName: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  hasWebsite: z.boolean().optional(),
  website: z.string().nullable().optional(),
  language: z.enum(["Tamil", "English"]).default("English"),
  tone: z.enum(["professional", "friendly", "concise"]).default("professional"),
  channel: z.enum(["whatsapp", "email"]).default("whatsapp")
});

const GenerateFollowupBodySchema = z.object({
  businessId: z.string().optional(),
  businessName: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  previousMessage: z.string().trim().min(3).max(2000),
  campaignStatus: z.string().trim().min(1).max(60).default("SENT"),
  lastInteraction: z.string().trim().max(500).optional(),
  followupNumber: z.coerce.number().int().min(1).max(10).default(1),
  language: z.enum(["Tamil", "English"]).default("English"),
  channel: z.enum(["whatsapp", "email"]).default("whatsapp")
});

const RecommendDemosBodySchema = z.object({
  businessId: z.string().optional(),
  businessName: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  hasWebsite: z.boolean().optional()
});

const PrioritizeLeadsBodySchema = z.object({
  businessIds: z.array(z.string()).min(1).max(25)
});

function getUserId(request: FastifyRequest): string | undefined {
  const raw = request.headers["x-user-id"];
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

export async function aiRoutes(app: FastifyInstance): Promise<void> {
  const llmService = new LLMService();

  await app.register(rateLimit, {
    max: 30,
    timeWindow: "1 minute"
  });

  // Server-side internal API authorization when INTERNAL_API_KEY is configured
  app.addHook("preHandler", async (request) => {
    if (!env.INTERNAL_API_KEY) return;
    const authHeader = request.headers.authorization;
    const apiKeyHeader = request.headers["x-api-key"];
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : undefined;
    const provided = bearer || (typeof apiKeyHeader === "string" ? apiKeyHeader.trim() : undefined);

    if (!provided || provided !== env.INTERNAL_API_KEY) {
      throw new AppError("Unauthorized AI API access", 401, "UNAUTHORIZED");
    }
  });

  app.get("/ai/status", async (_request, reply) => {
    const status = await llmService.getStatus();
    return reply.status(200).send(status);
  });

  app.get("/ai/local-status", async (_request, reply) => {
    const localProvider = new LocalLLMProvider();
    const [status, diagnostics] = await Promise.all([
      Promise.resolve(localProvider.getStatus()),
      localProvider.detectRuntimeHealth()
    ]);
    return reply.status(200).send({
      ...status,
      usage: localProvider.getUsage(),
      diagnostics
    });
  });

  app.post("/ai/test-connection", async (_request, reply) => {
    const result = await llmService.testConnection();
    return reply.status(200).send(result);
  });

  app.post("/ai/analyze-lead", { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const body = AnalyzeLeadBodySchema.parse(request.body);
    let business = null;

    if (body.businessId) {
      business = await prisma.business.findUnique({ where: { id: body.businessId } });
      if (!business) {
        throw new AppError("Business not found", 404, "NOT_FOUND");
      }
    }

    const businessName = business?.name ?? body.businessName;
    const category = business?.category ?? body.category ?? "General Business";
    const location =
      [business?.city, business?.state, business?.country].filter(Boolean).join(", ") ||
      body.location ||
      "Unknown location";

    if (!businessName) {
      throw new AppError("Provide either businessId or businessName", 400, "MISSING_BUSINESS");
    }

    const result = await llmService.analyzeLead({
      businessId: business?.id,
      userId: getUserId(request),
      businessName,
      category,
      location,
      description: body.description,
      hasWebsite: business ? business.hasWebsite : Boolean(body.hasWebsite),
      website: business ? business.website : body.website,
      hasPhone: Boolean(business?.phone),
      hasEmail: Boolean(business?.email)
    });

    return reply.status(200).send(result);
  });

  app.post("/ai/generate-outreach", { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const body = GenerateOutreachBodySchema.parse(request.body);
    let business = null;

    if (body.businessId) {
      business = await prisma.business.findUnique({ where: { id: body.businessId } });
      if (!business) {
        throw new AppError("Business not found", 404, "NOT_FOUND");
      }
    }

    const businessName = business?.name ?? body.businessName;
    const category = business?.category ?? body.category ?? "General Business";
    const location =
      [business?.city, business?.state].filter(Boolean).join(", ") || body.location || "Local area";

    if (!businessName) {
      throw new AppError("Provide either businessId or businessName", 400, "MISSING_BUSINESS");
    }

    const result = await llmService.generateOutreach({
      businessId: business?.id,
      userId: getUserId(request),
      businessName,
      category,
      location,
      hasWebsite: business ? business.hasWebsite : Boolean(body.hasWebsite),
      website: business ? business.website : body.website,
      language: body.language,
      tone: body.tone,
      channel: body.channel
    });

    return reply.status(200).send(result);
  });

  app.post("/ai/generate-followup", { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const body = GenerateFollowupBodySchema.parse(request.body);
    let business = null;

    if (body.businessId) {
      business = await prisma.business.findUnique({ where: { id: body.businessId } });
      if (!business) {
        throw new AppError("Business not found", 404, "NOT_FOUND");
      }
    }

    const businessName = business?.name ?? body.businessName;
    const category = business?.category ?? body.category ?? "General Business";
    const location =
      [business?.city, business?.state].filter(Boolean).join(", ") || body.location || "Local area";

    if (!businessName) {
      throw new AppError("Provide either businessId or businessName", 400, "MISSING_BUSINESS");
    }

    const result = await llmService.generateFollowup({
      businessId: business?.id,
      phone: business?.phone,
      email: business?.email,
      userId: getUserId(request),
      businessName,
      category,
      location,
      previousMessage: body.previousMessage,
      campaignStatus: body.campaignStatus,
      lastInteraction: body.lastInteraction,
      followupNumber: body.followupNumber,
      language: body.language,
      channel: body.channel
    });

    return reply.status(200).send(result);
  });

  app.post("/ai/recommend-demos", { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const body = RecommendDemosBodySchema.parse(request.body);
    let business = null;

    if (body.businessId) {
      business = await prisma.business.findUnique({ where: { id: body.businessId } });
      if (!business) {
        throw new AppError("Business not found", 404, "NOT_FOUND");
      }
    }

    const businessName = business?.name ?? body.businessName;
    const category = business?.category ?? body.category ?? "General Business";
    const location =
      [business?.city, business?.state].filter(Boolean).join(", ") || body.location || "Local area";

    if (!businessName) {
      throw new AppError("Provide either businessId or businessName", 400, "MISSING_BUSINESS");
    }

    const result = await llmService.recommendDemos({
      businessId: business?.id,
      businessName,
      category,
      location,
      hasWebsite: business ? business.hasWebsite : Boolean(body.hasWebsite),
      userId: getUserId(request)
    });

    return reply.status(200).send(result);
  });

  app.post("/ai/prioritize-leads", { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const body = PrioritizeLeadsBodySchema.parse(request.body);
    const businesses = await prisma.business.findMany({
      where: { id: { in: body.businessIds } }
    });

    if (businesses.length === 0) {
      throw new AppError("No matching businesses found", 404, "NOT_FOUND");
    }

    const result = await llmService.prioritizeLeads({
      leads: businesses.map((b) => ({
        id: b.id,
        name: b.name,
        category: b.category,
        city: b.city,
        hasWebsite: b.hasWebsite,
        hasPhone: Boolean(b.phone),
        hasEmail: Boolean(b.email),
        deterministicScore: b.leadScore
      })),
      userId: getUserId(request)
    });

    return reply.status(200).send(result);
  });

  app.post(
    "/ai/qualify-opportunity",
    { bodyLimit: 64 * 1024, preHandler: [requireAuth] },
    async (request, reply) => {
      const { businessId } = z.object({ businessId: z.string().min(1) }).parse(request.body);
      const business = await prisma.business.findUnique({ where: { id: businessId } });
      if (!business) {
        throw new AppError("Business not found", 404, "NOT_FOUND");
      }

      const location = [business.city, business.state, business.country].filter(Boolean).join(", ");
      const analysis = await llmService.analyzeLead({
        businessId: business.id,
        userId: getUserId(request),
        businessName: business.name,
        category: business.category,
        location: location || "Unknown",
        hasWebsite: business.hasWebsite,
        website: business.website,
        hasPhone: Boolean(business.phone),
        hasEmail: Boolean(business.email)
      });

      const buyingIntentScore = Math.min(
        100,
        Math.max(0, Math.round(business.leadScore * 0.6 + analysis.analysis.confidence_score * 40))
      );
      let latestAudit: { overallScore: number } | null = null;
      try {
        latestAudit =
          (await prisma.websiteAudit?.findFirst?.({
            where: { businessId: business.id, status: "COMPLETED" },
            orderBy: { createdAt: "desc" }
          })) ?? null;
      } catch {
        latestAudit = null;
      }

      const websiteWeaknessBonus = latestAudit
        ? latestAudit.overallScore < 60
          ? 20
          : latestAudit.overallScore < 80
            ? 12
            : 5
        : business.hasWebsite
          ? 10
          : 25;

      const conversionProbability = Math.min(
        100,
        Math.max(
          0,
          Math.round(
            buyingIntentScore * 0.7 +
              websiteWeaknessBonus +
              (business.whatsappOptIn ? 10 : 0)
          )
        )
      );
      const priorityTier =
        conversionProbability >= 70 ? "HIGH" : conversionProbability >= 45 ? "MEDIUM" : "LOW";
      const suggestedChannel = business.whatsappOptIn
        ? "WHATSAPP"
        : business.email
          ? "EMAIL"
          : "WHATSAPP";
      const recommendedFollowUpDays = priorityTier === "HIGH" ? 1 : priorityTier === "MEDIUM" ? 3 : 7;

      const status = await llmService.getStatus();
      const qualification = {
        buyingIntentScore,
        conversionProbability,
        priorityTier,
        recommendedNextAction: analysis.analysis.suggested_approach,
        recommendedFollowUpDays,
        suggestedChannel,
        provider: status.provider,
        model: analysis.model
      };

      await prisma.business.update({
        where: { id: business.id },
        data: {
          aiAnalysis: {
            ...(analysis.analysis as object),
            qualification
          }
        }
      });

      return reply.status(200).send({ qualification, analysis: analysis.analysis });
    }
  );
}
