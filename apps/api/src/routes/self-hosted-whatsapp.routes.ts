import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import { selfHostedWaQueue } from "../lib/queue.js";
import { ExperimentalLinkedDeviceAdapter } from "../services/messaging/whatsapp/experimental-linked.adapter.js";
import { renderTemplate } from "../utils/template.js";
import { normalizeToE164 } from "../utils/phone.js";
import {
  WebsiteStatusFilterSchema,
  evaluateCategoryRecipients
} from "../utils/whatsapp-filter.js";

const CreateAccountSchema = z.object({
  label: z.string().trim().min(2).max(80)
});

const EligibleRecipientsQuerySchema = z.object({
  categoryId: z.string().min(1),
  minLeadScore: z.coerce.number().int().min(0).max(100).default(0),
  websiteStatus: WebsiteStatusFilterSchema.default("all")
});

const SendCategoryCampaignSchema = z.object({
  accountId: z.string().min(1),
  categoryId: z.string().min(1),
  templateId: z.string().min(1).optional(),
  text: z.string().trim().min(1).max(2000),
  mediaAssetId: z.string().optional(),
  minLeadScore: z.coerce.number().int().min(0).max(100).default(0),
  websiteStatus: WebsiteStatusFilterSchema.default("all"),
  confirmed: z.literal(true)
});

const QueueSendSchema = z.object({
  accountId: z.string().min(1),
  businessId: z.string().min(1),
  type: z.enum(["text", "image", "video", "document"]).default("text"),
  text: z.string().trim().min(1).max(2000),
  mediaAssetId: z.string().optional(),
  idempotencyKey: z.string().min(4).max(120).optional()
});

export async function selfHostedWhatsappRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);
  const adapter = new ExperimentalLinkedDeviceAdapter();

  app.get("/self-hosted-whatsapp/accounts", async (_request, reply) => {
    const accounts = await prisma.selfHostedWhatsAppAccount.findMany({
      select: {
        id: true,
        label: true,
        status: true,
        qrCodeText: true,
        qrExpiresAt: true,
        deviceJid: true,
        displayName: true,
        lastConnectedAt: true,
        lastError: true,
        createdAt: true
      },
      orderBy: { createdAt: "desc" }
    });

    return reply.status(200).send({
      experimentalEnabled: env.EXPERIMENTAL_WA_ENABLED,
      accounts
    });
  });

  app.post("/self-hosted-whatsapp/accounts", async (request, reply) => {
    const body = CreateAccountSchema.parse(request.body);
    const account = await prisma.selfHostedWhatsAppAccount.create({
      data: {
        label: body.label,
        status: env.EXPERIMENTAL_WA_ENABLED ? "DISCONNECTED" : "DISABLED"
      },
      select: {
        id: true,
        label: true,
        status: true,
        createdAt: true
      }
    });
    return reply.status(201).send({ account });
  });

  app.post("/self-hosted-whatsapp/accounts/:id/connect", async (request, reply) => {
    const { id } = request.params as { id: string };
    const account = await prisma.selfHostedWhatsAppAccount.findUnique({ where: { id } });
    if (!account) {
      throw new AppError("WhatsApp account not found", 404, "ACCOUNT_NOT_FOUND");
    }
    await prisma.selfHostedWhatsAppAccount.update({
      where: { id },
      data: { status: "QR_PENDING", lastError: null }
    });
    await selfHostedWaQueue.add(
      "wa-connect",
      { action: "connect", accountId: id } as never,
      { jobId: `wa-connect-${id}-${Date.now()}` }
    );
    return reply.status(202).send({ status: "QR_PENDING" });
  });

  app.post("/self-hosted-whatsapp/accounts/:id/disconnect", async (request, reply) => {
    const { id } = request.params as { id: string };
    await selfHostedWaQueue.add(
      "wa-disconnect",
      { action: "disconnect", accountId: id } as never,
      { jobId: `wa-disconnect-${id}-${Date.now()}` }
    );
    return reply.status(202).send({ disconnected: true });
  });

  app.get("/self-hosted-whatsapp/accounts/:id/status", async (request, reply) => {
    const { id } = request.params as { id: string };
    const account = await prisma.selfHostedWhatsAppAccount.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        qrCodeText: true,
        qrExpiresAt: true,
        deviceJid: true,
        displayName: true,
        lastError: true
      }
    });
    if (!account) {
      throw new AppError("WhatsApp account not found", 404, "ACCOUNT_NOT_FOUND");
    }
    return reply.status(200).send(account);
  });

  app.post("/self-hosted-whatsapp/send", async (request, reply) => {
    if (!env.EXPERIMENTAL_WA_ENABLED) {
      throw new AppError(
        "Experimental self-hosted WhatsApp provider is disabled (EXPERIMENTAL_WA_ENABLED=false).",
        403,
        "PROVIDER_DISABLED_KILL_SWITCH"
      );
    }

    const body = QueueSendSchema.parse(request.body);
    const biz = await prisma.business.findUnique({ where: { id: body.businessId } });
    if (!biz) {
      throw new AppError("Business not found", 404, "NOT_FOUND");
    }
    const normalizedPhone = normalizeToE164(biz.phone);
    if (!normalizedPhone) {
      throw new AppError("Business has no valid phone number", 400, "MISSING_PHONE");
    }
    if (!biz.whatsappOptIn) {
      throw new AppError(
        "Recipient does not have explicit WhatsApp opt-in consent.",
        400,
        "OPT_IN_REQUIRED"
      );
    }

    const suppressed = await prisma.suppression.findUnique({
      where: { channel_value: { channel: "WHATSAPP", value: normalizedPhone } }
    });
    if (suppressed) {
      throw new AppError("Recipient is on the WhatsApp suppression list.", 409, "SUPPRESSED");
    }

    const idempotencyKey =
      body.idempotencyKey ??
      `wa-${body.accountId}-${body.businessId}-${crypto.createHash("sha256").update(body.text).digest("hex").slice(0, 12)}`;

    const existing = await prisma.message.findUnique({ where: { idempotencyKey } });
    if (existing) {
      return reply.status(200).send({
        queued: false,
        duplicatePrevented: true,
        message: existing
      });
    }

    await selfHostedWaQueue.add(
      "send-self-hosted-wa",
      {
        accountId: body.accountId,
        businessId: biz.id,
        to: normalizedPhone,
        type: body.type,
        text: body.text,
        mediaAssetId: body.mediaAssetId,
        idempotencyKey
      },
      { jobId: idempotencyKey }
    );

    return reply.status(202).send({
      queued: true,
      idempotencyKey
    });
  });

  app.post("/self-hosted-whatsapp/eligible-recipients", async (request, reply) => {
    const query = EligibleRecipientsQuerySchema.parse(request.body);
    const category = await prisma.businessCategory.findUnique({
      where: { id: query.categoryId },
      select: { id: true, name: true, slug: true }
    });

    if (!category) {
      throw new AppError("Business category not found", 404, "CATEGORY_NOT_FOUND");
    }

    const { breakdown, recipients } = await evaluateCategoryRecipients(category, {
      minLeadScore: query.minLeadScore,
      websiteStatus: query.websiteStatus
    });

    return reply.status(200).send({
      category,
      totalInFilter: recipients.length,
      eligibleCount: breakdown.eligibleCount,
      breakdown,
      recipients
    });
  });

  app.post("/self-hosted-whatsapp/send-category", async (request, reply) => {
    if (!env.EXPERIMENTAL_WA_ENABLED) {
      throw new AppError(
        "Experimental self-hosted WhatsApp provider is disabled (EXPERIMENTAL_WA_ENABLED=false).",
        403,
        "PROVIDER_DISABLED_KILL_SWITCH"
      );
    }

    const body = SendCategoryCampaignSchema.parse(request.body);
    const account = await prisma.selfHostedWhatsAppAccount.findUnique({
      where: { id: body.accountId }
    });
    if (!account || account.status !== "CONNECTED") {
      throw new AppError("Selected WhatsApp account is not connected", 400, "ACCOUNT_NOT_CONNECTED");
    }

    const category = await prisma.businessCategory.findUnique({
      where: { id: body.categoryId }
    });
    if (!category) {
      throw new AppError("Business category not found", 404, "CATEGORY_NOT_FOUND");
    }

    const { recipients } = await evaluateCategoryRecipients(category, {
      minLeadScore: body.minLeadScore,
      websiteStatus: body.websiteStatus
    });

    const seenBusinessIds = new Set<string>();
    const toQueue: Array<{
      bizId: string;
      normalizedPhone: string;
      rendered: string;
      idempotencyKey: string;
    }> = [];
    let skippedCount = 0;

    for (const biz of recipients) {
      if (seenBusinessIds.has(biz.id)) continue;
      seenBusinessIds.add(biz.id);

      const normalizedPhone = normalizeToE164(biz.phone);
      if (!biz.eligible || !normalizedPhone) {
        skippedCount += 1;
        continue;
      }

      const rendered = renderTemplate(body.text, {
        name: biz.name,
        business_name: biz.name,
        category: biz.category,
        city: biz.city ?? "",
        state: biz.state ?? "",
        website: biz.website ?? "No website",
        services: "Website & Digital Growth"
      }).rendered;

      const idempotencyKey = `wa-cat-${body.accountId}-${category.id}-${biz.id}-${crypto
        .createHash("sha256")
        .update(rendered)
        .digest("hex")
        .slice(0, 10)}`;

      const existing = await prisma.message.findUnique({ where: { idempotencyKey } });
      if (existing) {
        skippedCount += 1;
        continue;
      }

      toQueue.push({
        bizId: biz.id,
        normalizedPhone,
        rendered,
        idempotencyKey
      });
    }

    let campaignId: string | undefined;
    const leadIdByBusinessId = new Map<string, string>();
    if (toQueue.length > 0) {
      const createdCampaign = await prisma.$transaction(async (tx) => {
        const campaign = await tx.campaign.create({
          data: {
            name: `Category: ${category.name} (${new Date().toISOString().slice(0, 10)})`,
            channel: "WHATSAPP",
            templateBody: body.text,
            status: "SENDING",
            templateId: body.templateId ?? null,
            mediaAssetId: body.mediaAssetId ?? null,
            totalLeads: toQueue.length,
            approvedLeads: toQueue.length,
            startedAt: new Date()
          }
        });

        for (const item of toQueue) {
          const lead = await tx.campaignLead.create({
            data: {
              campaignId: campaign.id,
              businessId: item.bizId,
              status: "QUEUED",
              renderedMessage: item.rendered,
              approvalStatus: "APPROVED",
              approvedAt: new Date()
            }
          });
          leadIdByBusinessId.set(item.bizId, lead.id);
        }

        return campaign;
      });
      campaignId = createdCampaign.id;
    }

    let queuedCount = 0;
    for (const item of toQueue) {
      await selfHostedWaQueue.add(
        "send-self-hosted-wa",
        {
          accountId: body.accountId,
          businessId: item.bizId,
          to: item.normalizedPhone,
          type: body.mediaAssetId ? "image" : "text",
          text: item.rendered,
          mediaAssetId: body.mediaAssetId,
          idempotencyKey: item.idempotencyKey,
          campaignId,
          campaignLeadId: leadIdByBusinessId.get(item.bizId)
        },
        { jobId: item.idempotencyKey, delay: queuedCount * env.EXPERIMENTAL_WA_QUEUE_DELAY_MS }
      );
      queuedCount += 1;
    }

    return reply.status(202).send({
      queued: true,
      campaignId,
      categoryName: category.name,
      queuedCount,
      skippedCount
    });
  });

  app.get("/self-hosted-whatsapp/messages", async (_request, reply) => {
    const messages = await prisma.message.findMany({
      where: { provider: "experimental-linked-device" },
      include: {
        business: { select: { id: true, name: true, city: true } }
      },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    return reply.status(200).send({ messages });
  });
}
