import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { AppError } from "../lib/error-handler.js";
import { analyzeWebsite } from "../services/intelligence/website-intelligence.service.js";
import { classifyPublicEmail } from "../services/intelligence/email-intelligence.service.js";
import { classifyAndDraftReply } from "../services/intelligence/reply-intelligence.service.js";
import { extractDecisionMakersFromPublicText } from "../services/intelligence/decision-maker.service.js";

const WebsiteCheckSchema = z.object({
  businessId: z.string().optional(),
  url: z.string().url().optional()
});

const EmailCheckSchema = z.object({
  email: z.string().min(3),
  guessed: z.boolean().optional()
});

const ReplyCheckSchema = z.object({
  businessName: z.string().min(1).max(200),
  replyText: z.string().min(1).max(2000),
  useLocalLlm: z.boolean().optional().default(false)
});

const DecisionMakerCheckSchema = z.object({
  text: z.string().min(5).max(10000),
  sourceUrl: z.string().url()
});

export async function intelligenceRoutes(app: FastifyInstance): Promise<void> {
  app.post("/intelligence/website", async (request, reply) => {
    const body = WebsiteCheckSchema.parse(request.body);
    let targetUrl = body.url ?? null;

    if (body.businessId) {
      const biz = await prisma.business.findUnique({ where: { id: body.businessId } });
      if (!biz) {
        throw new AppError("Business not found", 404, "NOT_FOUND");
      }
      targetUrl = biz.website;
    }

    const result = await analyzeWebsite(targetUrl);
    return reply.status(200).send(result);
  });

  app.post("/intelligence/email", async (request, reply) => {
    const body = EmailCheckSchema.parse(request.body);
    const result = classifyPublicEmail(body.email, { guessed: body.guessed });
    return reply.status(200).send(result);
  });

  app.post("/intelligence/reply", async (request, reply) => {
    const body = ReplyCheckSchema.parse(request.body);
    const result = await classifyAndDraftReply({
      businessName: body.businessName,
      replyText: body.replyText,
      useLocalLlm: body.useLocalLlm
    });
    return reply.status(200).send(result);
  });

  app.post("/intelligence/decision-makers", async (request, reply) => {
    const body = DecisionMakerCheckSchema.parse(request.body);
    const candidates = extractDecisionMakersFromPublicText(body.text, body.sourceUrl);
    return reply.status(200).send({ candidates });
  });
}
