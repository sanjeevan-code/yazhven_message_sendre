import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import { decryptSecret, encryptSecret } from "../services/crypto.service.js";
import { classifyAndDraftReply } from "../services/intelligence/reply-intelligence.service.js";
import { MetaCloudWhatsAppProvider } from "../services/messaging/whatsapp/meta-cloud.provider.js";

const ConnectWhatsAppSchema = z.object({
  phoneNumberId: z.string().trim().min(5),
  wabaId: z.string().trim().min(5),
  accessToken: z.string().trim().min(10),
  webhookVerifyToken: z.string().trim().min(4)
});

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        statuses?: Array<{
          id?: string;
          status?: string;
          errors?: Array<{ message?: string }>;
        }>;
        messages?: Array<{
          from?: string;
          text?: { body?: string };
        }>;
      };
    }>;
  }>;
}

export async function whatsappRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request, reply) => {
    if (request.url.includes("/whatsapp/webhook")) return;
    await requireAuth(request, reply);
  });

  app.get("/whatsapp/status", async (_request, reply) => {
    const conn = await prisma.whatsAppConnection.findFirst({
      orderBy: { updatedAt: "desc" }
    });

    return reply.status(200).send({
      mockMode: env.WHATSAPP_MOCK_MODE,
      connected: conn?.status === "CONNECTED",
      connection: conn
        ? {
            id: conn.id,
            phoneNumberId: conn.phoneNumberId,
            wabaId: conn.wabaId,
            displayPhoneNumber: conn.displayPhoneNumber,
            status: conn.status,
            lastVerifiedAt: conn.lastVerifiedAt,
            hasAccessToken: Boolean(conn.encryptedAccessToken)
          }
        : null
    });
  });

  app.post("/whatsapp/connect", async (request, reply) => {
    const input = ConnectWhatsAppSchema.parse(request.body);
    const encryptedAccessToken = encryptSecret(input.accessToken);

    const conn = await prisma.whatsAppConnection.upsert({
      where: { phoneNumberId: input.phoneNumberId },
      update: {
        wabaId: input.wabaId,
        encryptedAccessToken,
        webhookVerifyToken: input.webhookVerifyToken,
        status: "CONNECTED"
      },
      create: {
        phoneNumberId: input.phoneNumberId,
        wabaId: input.wabaId,
        encryptedAccessToken,
        webhookVerifyToken: input.webhookVerifyToken,
        status: "CONNECTED"
      }
    });

    return reply.status(200).send({
      connection: {
        id: conn.id,
        phoneNumberId: conn.phoneNumberId,
        wabaId: conn.wabaId,
        status: conn.status
      }
    });
  });

  app.post("/whatsapp/test", async (_request, reply) => {
    const conn = await prisma.whatsAppConnection.findFirst({
      where: { status: "CONNECTED" },
      orderBy: { updatedAt: "desc" }
    });

    if (!conn) {
      return reply.status(200).send({
        ok: false,
        mockMode: env.WHATSAPP_MOCK_MODE,
        message: "No WhatsApp Business Cloud API connection configured."
      });
    }

    const provider = new MetaCloudWhatsAppProvider({
      phoneNumberId: conn.phoneNumberId,
      accessToken: decryptSecret(conn.encryptedAccessToken)
    });
    const status = await provider.checkStatus();

    await prisma.whatsAppConnection.update({
      where: { id: conn.id },
      data: {
        status: status.isConfigured ? "CONNECTED" : "ERROR",
        displayPhoneNumber: status.displayPhoneNumber ?? conn.displayPhoneNumber,
        lastVerifiedAt: new Date()
      }
    });

    return reply.status(200).send({
      ok: status.isConfigured,
      mockMode: env.WHATSAPP_MOCK_MODE,
      message: status.message
    });
  });

  app.post("/whatsapp/disconnect", async (_request, reply) => {
    await prisma.whatsAppConnection.updateMany({
      data: { status: "DISCONNECTED" }
    });
    return reply.status(200).send({ disconnected: true });
  });

  // Meta Webhook Verification (GET)
  app.get("/whatsapp/webhook", async (request, reply) => {
    const query = request.query as {
      "hub.mode"?: string;
      "hub.verify_token"?: string;
      "hub.challenge"?: string;
    };

    const mode = query["hub.mode"];
    const token = query["hub.verify_token"];
    const challenge = query["hub.challenge"];

    const conn = await prisma.whatsAppConnection.findFirst({
      where: { status: "CONNECTED" }
    });

    if (mode === "subscribe" && conn && token === conn.webhookVerifyToken && challenge) {
      return reply.status(200).send(challenge);
    }

    throw new AppError("Webhook verification failed", 403, "WEBHOOK_FORBIDDEN");
  });

  // Meta Webhook Events (POST) - Statuses & Incoming Replies
  app.post("/whatsapp/webhook", async (request, reply) => {
    const body = request.body as MetaWebhookPayload;

    await prisma.webhookEvent.create({
      data: {
        provider: "meta-whatsapp",
        eventType: "webhook",
        payload: body as object
      }
    });

    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value) continue;

        // 1. Delivery Status Updates
        for (const st of value.statuses ?? []) {
          if (!st.id || !st.status) continue;
          const msg = await prisma.message.findFirst({
            where: { providerMessageId: st.id }
          });
          if (!msg) continue;

          const upper = st.status.toUpperCase();
          const mappedStatus =
            upper === "DELIVERED"
              ? "DELIVERED"
              : upper === "READ"
                ? "READ"
                : upper === "FAILED"
                  ? "FAILED"
                  : "SENT";

          await prisma.message.update({
            where: { id: msg.id },
            data: {
              status: mappedStatus,
              error: st.errors?.[0]?.message
            }
          });

          if (msg.campaignLeadId) {
            const lead = await prisma.campaignLead.update({
              where: { id: msg.campaignLeadId },
              data: {
                status: mappedStatus,
                ...(mappedStatus === "DELIVERED" ? { deliveredAt: new Date() } : {}),
                ...(mappedStatus === "READ" ? { readAt: new Date() } : {})
              }
            });

            if (mappedStatus === "DELIVERED") {
              await prisma.campaign.update({
                where: { id: lead.campaignId },
                data: { deliveredCount: { increment: 1 } }
              });
            } else if (mappedStatus === "READ") {
              await prisma.campaign.update({
                where: { id: lead.campaignId },
                data: { readCount: { increment: 1 } }
              });
            }
          }
        }

        // 2. Incoming Replies & Opt-Outs
        for (const incoming of value.messages ?? []) {
          const fromPhone = incoming.from ? `+${incoming.from.replace(/[^\d]/g, "")}` : null;
          const replyText = incoming.text?.body?.trim();
          if (!fromPhone || !replyText) continue;

          const biz = await prisma.business.findFirst({
            where: { phone: fromPhone }
          });

          const classified = await classifyAndDraftReply({
            businessName: biz?.name ?? fromPhone,
            replyText,
            useLocalLlm: true
          });

          if (classified.shouldSuppress) {
            await prisma.suppression.upsert({
              where: { channel_value: { channel: "WHATSAPP", value: fromPhone } },
              update: { reason: "WhatsApp reply opt-out" },
              create: { channel: "WHATSAPP", value: fromPhone, reason: "WhatsApp reply opt-out" }
            });
          }

          if (biz) {
            const activeLeads = await prisma.campaignLead.findMany({
              where: { businessId: biz.id },
              orderBy: { createdAt: "desc" },
              take: 1
            });

            if (activeLeads[0]) {
              await prisma.campaignLead.update({
                where: { id: activeLeads[0].id },
                data: {
                  repliedAt: new Date(),
                  replyText,
                  replyIntent: classified.intent
                }
              });

              await prisma.campaign.update({
                where: { id: activeLeads[0].campaignId },
                data: { replyCount: { increment: 1 } }
              });
            }

            // Stop pending follow-ups
            await prisma.followUpTask.updateMany({
              where: { businessId: biz.id, status: "PENDING" },
              data: {
                status: classified.shouldSuppress ? "SKIPPED_OPT_OUT" : "SKIPPED_REPLIED"
              }
            });
          }
        }
      }
    }

    return reply.status(200).send({ received: true });
  });

  app.get("/whatsapp/replies", async (_request, reply) => {
    const replies = await prisma.campaignLead.findMany({
      where: { repliedAt: { not: null } },
      include: {
        business: { select: { id: true, name: true, phone: true, category: true, city: true } },
        campaign: { select: { id: true, name: true } }
      },
      orderBy: { repliedAt: "desc" },
      take: 100
    });
    return reply.status(200).send({ replies });
  });
}
