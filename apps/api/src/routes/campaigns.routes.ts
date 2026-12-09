import type { FastifyInstance } from "fastify";
import { prisma, type Prisma } from "@leadflow/database";
import { z } from "zod";
import { campaignSendQueue } from "../lib/queue.js";
import { renderTemplate } from "../utils/template.js";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import { classifyIndianPhoneCapability, validateAndNormalizePhone } from "../utils/phone.js";
import { env } from "../config/env.js";
import { mediaFileExists } from "../services/storage/local-storage.service.js";

async function getRecentlyContactedPhones(
  phones: string[],
  cooldownDays = env.CROSS_CAMPAIGN_COOLDOWN_DAYS
): Promise<Set<string>> {
  if (phones.length === 0) return new Set();
  const cutoff = new Date(Date.now() - cooldownDays * 24 * 60 * 60 * 1000);
  const recent = await prisma.message.findMany({
    where: {
      recipientAddress: { in: phones },
      status: { in: ["SENT", "DELIVERED", "READ"] },
      createdAt: { gte: cutoff }
    },
    select: { recipientAddress: true }
  });
  return new Set(recent.map((m) => m.recipientAddress));
}

const TargetFilterSchema = z.object({
  mode: z
    .enum(["all", "without_website", "categories", "locations", "manual"])
    .default("without_website"),
  categories: z.array(z.string()).optional(),
  cities: z.array(z.string()).optional(),
  businessIds: z.array(z.string()).optional()
});

const CreateCampaignSchema = z.object({
  name: z.string().trim().min(2).max(120),
  channel: z.enum(["WHATSAPP", "EMAIL"]).default("WHATSAPP"),
  templateId: z.string().optional(),
  mediaAssetId: z.string().optional().nullable(),
  templateBody: z.string().trim().min(5),
  businessIds: z.array(z.string()).min(1).max(500),
  sendingRatePerMin: z.coerce.number().int().min(1).max(120).default(20),
  scheduledAt: z.string().datetime().optional(),
  consentConfirmed: z.boolean().optional()
});

function buildTargetWhere(filter: z.infer<typeof TargetFilterSchema>): Prisma.BusinessWhereInput {
  const where: Prisma.BusinessWhereInput = {};
  if (filter.mode === "without_website") {
    where.hasWebsite = false;
  } else if (filter.mode === "categories" && filter.categories?.length) {
    where.category = { in: filter.categories };
  } else if (filter.mode === "locations" && filter.cities?.length) {
    where.city = { in: filter.cities };
  } else if (filter.mode === "manual" && filter.businessIds?.length) {
    where.id = { in: filter.businessIds };
  }
  return where;
}

export async function campaignsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  app.get("/campaigns/analytics/summary", async (_request, reply) => {
    const [campaignsAgg, totalLeads, interestedCount, optOutCount] = await Promise.all([
      prisma.campaign.aggregate({
        _count: { id: true },
        _sum: {
          totalLeads: true,
          sentCount: true,
          deliveredCount: true,
          readCount: true,
          failedCount: true,
          replyCount: true
        }
      }),
      prisma.campaignLead.count(),
      prisma.campaignLead.count({ where: { replyIntent: "INTERESTED" } }),
      prisma.suppression.count({ where: { channel: "WHATSAPP" } })
    ]);

    return reply.status(200).send({
      totalCampaigns: campaignsAgg._count.id,
      totalRecipients: campaignsAgg._sum.totalLeads ?? totalLeads,
      messagesSent: campaignsAgg._sum.sentCount ?? 0,
      deliveredMessages: campaignsAgg._sum.deliveredCount ?? 0,
      readMessages: campaignsAgg._sum.readCount ?? 0,
      failedMessages: campaignsAgg._sum.failedCount ?? 0,
      repliesReceived: campaignsAgg._sum.replyCount ?? 0,
      interestedLeads: interestedCount,
      optOuts: optOutCount
    });
  });

  app.post("/campaigns/preview-targets", async (request, reply) => {
    const filter = TargetFilterSchema.parse(request.body);
    const where = buildTargetWhere(filter);

    const [businesses, suppressions] = await Promise.all([
      prisma.business.findMany({
        where,
        orderBy: [{ leadScore: "desc" }, { createdAt: "desc" }],
        take: 200
      }),
      prisma.suppression.findMany({ where: { channel: "WHATSAPP" } })
    ]);

    const suppressedSet = new Set(suppressions.map((s) => s.value));
    const candidatePhones = businesses
      .map((b) => b.phone?.trim())
      .filter((p): p is string => Boolean(p));
    const alreadyContactedSet = await getRecentlyContactedPhones(candidatePhones);

    let noPhone = 0;
    let landlineCount = 0;
    let suppressedCount = 0;
    let alreadyContactedCount = 0;
    const optedOutCount = 0;
    const items = businesses.map((b) => {
      const hasPhone = Boolean(b.phone && b.phone.trim().length > 0);
      const norm = hasPhone && b.phone ? validateAndNormalizePhone(b.phone) : null;
      const isWhatsappCapable = Boolean(norm?.valid && norm.capability === "WHATSAPP_CAPABLE");
      const suppressed = Boolean(b.phone && suppressedSet.has(b.phone));
      const alreadyContacted = Boolean(b.phone && alreadyContactedSet.has(b.phone.trim()));
      if (!hasPhone) noPhone += 1;
      else if (!isWhatsappCapable) landlineCount += 1;
      else if (suppressed) suppressedCount += 1;
      else if (alreadyContacted) alreadyContactedCount += 1;
      const eligible = hasPhone && isWhatsappCapable && !suppressed && !alreadyContacted;
      return {
        ...b,
        hasPhone,
        isWhatsappCapable,
        suppressed,
        alreadyContacted,
        eligible,
        ineligibleReason: !hasPhone
          ? "Missing phone number"
          : !isWhatsappCapable
            ? "Landline / non-mobile number"
            : suppressed
              ? "On suppression / opt-out list"
              : alreadyContacted
                ? "ALREADY_CONTACTED"
                : null
      };
    });

    return reply.status(200).send({
      items,
      total: items.length,
      eligibleCount: items.filter((i) => i.eligible).length,
      breakdown: {
        totalFound: items.length,
        noPhone,
        landline: landlineCount,
        suppressed: suppressedCount,
        alreadyContacted: alreadyContactedCount,
        optedOut: optedOutCount,
        filteredByScoreOrWebsite: 0
      }
    });
  });

  app.get("/campaigns", async (_request, reply) => {
    const campaigns = await prisma.campaign.findMany({
      include: {
        mediaAsset: { select: { id: true, title: true, type: true, url: true } }
      },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    return reply.status(200).send({ campaigns });
  });

  app.get("/campaigns/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const campaign = await prisma.campaign.findUnique({
      where: { id },
      include: {
        mediaAsset: true,
        leads: {
          include: {
            business: {
              select: {
                id: true,
                name: true,
                category: true,
                city: true,
                phone: true,
                whatsappOptIn: true
              }
            }
          },
          orderBy: { createdAt: "desc" }
        }
      }
    });

    if (!campaign) {
      throw new AppError("Campaign not found", 404, "NOT_FOUND");
    }

    return reply.status(200).send({ campaign });
  });

  app.post("/campaigns", async (request, reply) => {
    const input = CreateCampaignSchema.parse(request.body);
    if (input.consentConfirmed !== true) {
      throw new AppError("Bulk consent confirmation checkbox must be ticked before sending", 400, "CONSENT_REQUIRED");
    }

    const rawBusinesses = await prisma.business.findMany({
      where: { id: { in: input.businessIds } }
    });
    const businesses = rawBusinesses.filter((b) => {
      if (!b.phone) return false;
      const norm = validateAndNormalizePhone(b.phone);
      return norm.valid && norm.capability === "WHATSAPP_CAPABLE";
    });

    if (businesses.length === 0) {
      throw new AppError("No valid businesses found for campaign", 400, "NO_LEADS");
    }

    if (input.mediaAssetId) {
      const asset = await prisma.mediaAsset.findUnique({
        where: { id: input.mediaAssetId },
        select: { storageKey: true }
      });
      if (!asset || !mediaFileExists(asset.storageKey)) {
        throw new AppError(
          "Campaign media file is missing on disk. Re-upload the media before sending.",
          400,
          "MEDIA_NOT_FOUND"
        );
      }
    }

    if (input.templateId) {
      const tpl = await prisma.messageTemplate.findUnique({
        where: { id: input.templateId },
        include: { mediaAsset: { select: { storageKey: true } } }
      });
      if (tpl?.mediaAsset && !mediaFileExists(tpl.mediaAsset.storageKey)) {
        throw new AppError(
          "Template media file is missing on disk. Re-upload the media before sending.",
          400,
          "MEDIA_NOT_FOUND"
        );
      }

      const categories = [...new Set(businesses.map((b) => b.category))];
      const existingActive = await prisma.campaign.findFirst({
        where: {
          templateId: input.templateId,
          status: { in: ["SENDING", "PAUSED"] },
          leads: { some: { business: { category: { in: categories } } } }
        },
        select: { id: true, name: true, status: true }
      });
      if (existingActive) {
        throw new AppError(
          `A campaign "${existingActive.name}" for this category and template is already ${existingActive.status}. Resume or cancel it before creating another.`,
          409,
          "DUPLICATE_ACTIVE_CAMPAIGN"
        );
      }
    }

    const alreadyContactedSet = await getRecentlyContactedPhones(
      businesses.map((b) => b.phone!.trim())
    );

    const userId = (request as { authUser?: { id?: string } }).authUser?.id ?? "system";
    await prisma.business.updateMany({
      where: { id: { in: businesses.map((b) => b.id) } },
      data: {
        whatsappOptIn: true,
        consentSource: `bulk_confirm:${userId}`
      }
    });

    const campaign = await prisma.campaign.create({
      data: {
        name: input.name,
        channel: input.channel,
        templateId: input.templateId,
        mediaAssetId: input.mediaAssetId || null,
        templateBody: input.templateBody,
        status: input.scheduledAt ? "SCHEDULED" : "DRAFT",
        totalLeads: businesses.length,
        sendingRatePerMin: input.sendingRatePerMin,
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null
      }
    });

    for (const biz of businesses) {
      const rendered = renderTemplate(input.templateBody, {
        name: biz.name,
        business_name: biz.name,
        category: biz.category,
        city: biz.city ?? "",
        state: biz.state ?? "",
        website: biz.website ?? "No website",
        services: "Website Design & Digital Growth"
      });

      const isAlreadyContacted = Boolean(biz.phone && alreadyContactedSet.has(biz.phone.trim()));
      await prisma.campaignLead.create({
        data: {
          campaignId: campaign.id,
          businessId: biz.id,
          channel: input.channel,
          renderedMessage: rendered.rendered,
          approvalStatus: "PENDING_APPROVAL",
          status: isAlreadyContacted ? "SKIPPED" : "PENDING",
          error: isAlreadyContacted ? "ALREADY_CONTACTED" : null
        }
      });
    }

    return reply.status(201).send({ campaign });
  });

  app.post("/campaigns/:id/approve-all", async (request, reply) => {
    const { id } = request.params as { id: string };
    const campaign = await prisma.campaign.findUnique({ where: { id } });
    if (!campaign) {
      throw new AppError("Campaign not found", 404, "NOT_FOUND");
    }

    const updated = await prisma.campaignLead.updateMany({
      where: { campaignId: id, approvalStatus: "PENDING_APPROVAL" },
      data: { approvalStatus: "APPROVED", approvedAt: new Date() }
    });

    await prisma.campaign.update({
      where: { id },
      data: { approvedLeads: { increment: updated.count } }
    });

    return reply.status(200).send({ approvedCount: updated.count });
  });

  app.post("/campaigns/:id/launch", async (request, reply) => {
    const { id } = request.params as { id: string };
    const campaign = await prisma.campaign.findUnique({
      where: { id },
      include: {
        leads: {
          where: {
            approvalStatus: "APPROVED",
            status: "PENDING"
          }
        }
      }
    });

    if (!campaign) {
      throw new AppError("Campaign not found", 404, "NOT_FOUND");
    }

    if (campaign.leads.length === 0) {
      throw new AppError(
        "No approved pending leads found. Explicit human approval is required before sending.",
        400,
        "APPROVAL_REQUIRED"
      );
    }

    await prisma.campaign.update({
      where: { id },
      data: { status: "SENDING", startedAt: campaign.startedAt ?? new Date() }
    });

    const delayPerMsgMs = Math.max(500, Math.round(60000 / Math.max(1, campaign.sendingRatePerMin)));

    for (let i = 0; i < campaign.leads.length; i += 1) {
      const lead = campaign.leads[i];
      await prisma.campaignLead.update({
        where: { id: lead.id },
        data: { status: "QUEUED" }
      });

      await campaignSendQueue.add(
        "send-campaign-lead",
        { campaignLeadId: lead.id },
        {
          jobId: `send-${lead.id}`,
          delay: i * delayPerMsgMs
        }
      );
    }

    return reply.status(202).send({
      launched: true,
      queuedLeads: campaign.leads.length
    });
  });

  app.post("/campaigns/:id/pause", async (request, reply) => {
    const { id } = request.params as { id: string };
    const updated = await prisma.campaign.update({
      where: { id },
      data: { status: "PAUSED" }
    });
    return reply.status(200).send({ campaign: updated });
  });

  app.post("/campaigns/:id/resume", async (request, reply) => {
    const { id } = request.params as { id: string };
    const updated = await prisma.campaign.update({
      where: { id },
      data: { status: "SENDING" }
    });

    const pendingApproved = await prisma.campaignLead.findMany({
      where: { campaignId: id, approvalStatus: "APPROVED", status: { in: ["PENDING", "QUEUED"] } }
    });

    for (const lead of pendingApproved) {
      await campaignSendQueue.add(
        "send-campaign-lead",
        { campaignLeadId: lead.id },
        { jobId: `resume-${lead.id}-${Date.now()}` }
      );
    }

    return reply.status(200).send({ campaign: updated, requeued: pendingApproved.length });
  });

  app.post("/campaigns/:id/cancel", async (request, reply) => {
    const { id } = request.params as { id: string };
    const updated = await prisma.campaign.update({
      where: { id },
      data: { status: "CANCELLED" }
    });
    await prisma.campaignLead.updateMany({
      where: { campaignId: id, status: { in: ["PENDING", "QUEUED"] } },
      data: { status: "CANCELLED" }
    });
    return reply.status(200).send({ campaign: updated });
  });
}
