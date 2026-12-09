import type { FastifyInstance } from "fastify";
import { prisma, type MediaAssetType } from "@leadflow/database";
import { z } from "zod";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import {
  ALLOWED_MEDIA_MIME_TYPES,
  LocalMediaStorage,
  mediaFileExists
} from "../services/storage/local-storage.service.js";

const RenameMediaSchema = z.object({
  title: z.string().trim().min(1).max(150),
  description: z.string().trim().max(500).optional()
});

export async function mediaRoutes(app: FastifyInstance): Promise<void> {
  const storage = new LocalMediaStorage();

  app.get("/media", async (request, reply) => {
    const query = request.query as { search?: string; type?: string };
    const assets = await prisma.mediaAsset.findMany({
      where: {
        isActive: true,
        ...(query.type && query.type !== "ALL"
          ? { type: query.type as MediaAssetType }
          : {}),
        ...(query.search
          ? {
              OR: [
                { title: { contains: query.search, mode: "insensitive" } },
                { fileName: { contains: query.search, mode: "insensitive" } }
              ]
            }
          : {})
      },
      orderBy: { createdAt: "desc" }
    });
    return reply.status(200).send({
      assets: assets.map((a) => ({ ...a, fileExists: mediaFileExists(a.storageKey) }))
    });
  });

  app.post("/media/upload", { preHandler: [requireAuth] }, async (request, reply) => {
    const parts = request.files();
    const created = [];

    for await (const part of parts) {
      const buffer = await part.toBuffer();
      const allowed = ALLOWED_MEDIA_MIME_TYPES.get(part.mimetype.toLowerCase());
      if (!allowed) {
        throw new AppError(
          `Unsupported media format (${part.mimetype}). Allowed: JPG, JPEG, PNG, WEBP, MP4, PDF.`,
          400,
          "UNSUPPORTED_MEDIA_TYPE"
        );
      }
      const saved = await storage.saveFile({
        buffer,
        originalFileName: part.filename,
        mimeType: part.mimetype
      });

      const asset = await prisma.mediaAsset.create({
        data: {
          title: part.filename.replace(/\.[^.]+$/, ""),
          type: allowed.assetType,
          url: saved.url,
          fileName: saved.fileName,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          storageKey: saved.storageKey,
          storageProvider: storage.name
        }
      });
      created.push(asset);
    }

    if (created.length === 0) {
      throw new AppError("No media files uploaded", 400, "NO_FILES");
    }

    return reply.status(201).send({ assets: created });
  });

  app.patch("/media/:id", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = RenameMediaSchema.parse(request.body);
    const existing = await prisma.mediaAsset.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Media asset not found", 404, "NOT_FOUND");
    }

    const updated = await prisma.mediaAsset.update({
      where: { id },
      data: {
        title: body.title,
        ...(body.description !== undefined ? { description: body.description } : {})
      }
    });
    return reply.status(200).send({ asset: updated });
  });

  app.delete("/media/:id", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await prisma.mediaAsset.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Media asset not found", 404, "NOT_FOUND");
    }

    if (existing.storageKey) {
      await storage.deleteFile(existing.storageKey);
    }
    await prisma.mediaAsset.delete({ where: { id } });
    return reply.status(200).send({ deleted: true });
  });
}
