import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { AppError } from "../lib/error-handler.js";

const DraftQuerySchema = z.object({
  businessId: z.string().optional(),
  status: z
    .enum(["PENDING_AI", "PENDING_APPROVAL", "APPROVED", "REJECTED", "SENT"])
    .optional()
});

export async function outreachDraftsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/outreach-drafts", async (request, reply) => {
    const query = DraftQuerySchema.parse(request.query);
    const drafts = await prisma.outreachDraft.findMany({
      where: {
        ...(query.businessId ? { businessId: query.businessId } : {}),
        ...(query.status ? { status: query.status } : {})
      },
      include: {
        business: {
          select: { id: true, name: true, category: true, city: true }
        }
      },
      orderBy: { createdAt: "desc" },
      take: 100
    });
    return reply.status(200).send({ drafts });
  });

  app.post("/outreach-drafts/:id/approve", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await prisma.outreachDraft.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Outreach draft not found", 404, "NOT_FOUND");
    }

    const updated = await prisma.outreachDraft.update({
      where: { id },
      data: {
        status: "APPROVED",
        approvedAt: new Date()
      }
    });
    return reply.status(200).send({ draft: updated });
  });

  app.post("/outreach-drafts/:id/reject", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await prisma.outreachDraft.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Outreach draft not found", 404, "NOT_FOUND");
    }

    const updated = await prisma.outreachDraft.update({
      where: { id },
      data: { status: "REJECTED" }
    });
    return reply.status(200).send({ draft: updated });
  });
}
