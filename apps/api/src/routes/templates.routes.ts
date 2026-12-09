import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { extractTemplateVariables, renderTemplate } from "../utils/template.js";
import { AppError } from "../lib/error-handler.js";
import { mediaFileExists } from "../services/storage/local-storage.service.js";

const CreateTemplateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  channel: z.enum(["WHATSAPP", "EMAIL"]).default("WHATSAPP"),
  language: z.string().trim().min(2).max(10).default("en"),
  subject: z.string().trim().optional(),
  body: z.string().trim().min(5),
  mediaAssetId: z.string().optional().nullable(),
  mediaCaption: z.string().trim().max(1024).optional().nullable()
});

const PreviewTemplateSchema = z.object({
  templateBody: z.string().min(1),
  sampleData: z.record(z.unknown()).default({})
});

export async function templatesRoutes(app: FastifyInstance): Promise<void> {
  app.get("/templates", async (_request, reply) => {
    const templates = await prisma.messageTemplate.findMany({
      include: {
        mediaAsset: true
      },
      orderBy: { updatedAt: "desc" }
    });
    return reply.status(200).send({
      templates: templates.map((t) => ({
        ...t,
        mediaAsset: t.mediaAsset
          ? { ...t.mediaAsset, fileExists: mediaFileExists(t.mediaAsset.storageKey) }
          : null
      }))
    });
  });

  app.post("/templates", async (request, reply) => {
    const input = CreateTemplateSchema.parse(request.body);
    const variables = extractTemplateVariables(
      `${input.body} ${input.mediaCaption ?? ""}`
    );

    const existing = await prisma.messageTemplate.findUnique({
      where: { name: input.name }
    });
    if (existing) {
      throw new AppError("A template with this name already exists", 409, "DUPLICATE_TEMPLATE");
    }

    const template = await prisma.messageTemplate.create({
      data: {
        name: input.name,
        channel: input.channel,
        language: input.language,
        subject: input.subject,
        body: input.body,
        variables,
        mediaAssetId: input.mediaAssetId || null,
        mediaCaption: input.mediaCaption || null
      },
      include: { mediaAsset: true }
    });

    return reply.status(201).send({ template });
  });

  app.post("/templates/preview", async (request, reply) => {
    const { templateBody, sampleData } = PreviewTemplateSchema.parse(request.body);
    const result = renderTemplate(templateBody, sampleData);
    return reply.status(200).send(result);
  });
}
