import type { FastifyInstance } from "fastify";
import { prisma, type Prisma } from "@leadflow/database";
import { z } from "zod";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import {
  isValidPhoneNumber,
  normalizePhoneForComparison
} from "../utils/whatsapp-filter.js";

const WhatsAppConsentSchema = z.object({
  optedIn: z.boolean(),
  consentSource: z.string().trim().min(3, "Consent source is required").max(160)
});

const UpdateCrmSchema = z.object({
  pipelineStage: z
    .enum([
      "NEW",
      "ANALYZED",
      "QUALIFIED",
      "CONTACTED",
      "INTERESTED",
      "FOLLOW_UP",
      "PROPOSAL",
      "WON",
      "LOST"
    ])
    .optional(),
  assignedToId: z.string().nullable().optional()
});

const AddNoteSchema = z.object({
  note: z.string().trim().min(1, "Note cannot be empty").max(1000)
});

const ScheduleFollowUpSchema = z.object({
  title: z.string().trim().min(2, "Follow-up title is required").max(160),
  dueAt: z.string().trim().min(1, "Due date is required"),
  channel: z.enum(["WHATSAPP", "EMAIL"]).optional().default("WHATSAPP")
});

const UpdateFollowUpStatusSchema = z.object({
  status: z.enum(["COMPLETED", "CANCELLED"])
});

const BusinessListQuerySchema = z.object({
  search: z.string().optional(),
  category: z.string().optional(),
  categoryId: z.string().optional(),
  city: z.string().optional(),
  hasWebsite: z.enum(["true", "false", "all"]).optional().default("all"),
  hasPhone: z.enum(["true", "false", "all"]).optional().default("all"),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

export async function businessesRoutes(app: FastifyInstance): Promise<void> {
  app.get("/businesses", async (request, reply) => {
    const query = BusinessListQuerySchema.parse(request.query);
    const where: Prisma.BusinessWhereInput = {};

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: "insensitive" } },
        { category: { contains: query.search, mode: "insensitive" } },
        { city: { contains: query.search, mode: "insensitive" } },
        { phone: { contains: query.search, mode: "insensitive" } }
      ];
    }

    if (query.category && query.category !== "all") {
      where.category = query.category;
    }

    if (query.categoryId) {
      where.categoryId = query.categoryId;
    }

    if (query.city) {
      where.city = { contains: query.city, mode: "insensitive" };
    }

    if (query.hasWebsite === "true") {
      where.hasWebsite = true;
    } else if (query.hasWebsite === "false") {
      where.hasWebsite = false;
    }

    if (query.hasPhone === "true") {
      where.phone = { not: null };
    } else if (query.hasPhone === "false") {
      where.phone = null;
    }

    if (query.minScore !== undefined) {
      where.leadScore = { gte: query.minScore };
    }

    const skip = (query.page - 1) * query.limit;

    const [items, total, withoutWebsiteTotal, avgScoreResult] = await Promise.all([
      prisma.business.findMany({
        where,
        orderBy: [{ leadScore: "desc" }, { createdAt: "desc" }],
        skip,
        take: query.limit
      }),
      prisma.business.count({ where }),
      prisma.business.count({ where: { ...where, hasWebsite: false } }),
      prisma.business.aggregate({
        where,
        _avg: { leadScore: true }
      })
    ]);

    return reply.status(200).send({
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit))
      },
      summary: {
        total,
        withoutWebsite: withoutWebsiteTotal,
        averageLeadScore: Math.round(avgScoreResult._avg.leadScore ?? 0)
      }
    });
  });

  app.get("/businesses/:id", async (request, reply) => {
    const { id } = request.params as { id: string };

    const [business, teamMembers] = await Promise.all([
      prisma.business.findUnique({
        where: { id },
        include: {
          categoryRel: true,
          leadSources: true,
          assignedTo: {
            include: { user: { select: { id: true, name: true, email: true } } }
          },
          followUpTasks: { orderBy: { scheduledFor: "asc" } },
          crmActivities: { orderBy: { createdAt: "desc" }, take: 50 },
          messages: { orderBy: { createdAt: "desc" }, take: 25 },
          results: {
            include: {
              search: {
                select: {
                  id: true,
                  placeName: true,
                  createdAt: true
                }
              }
            }
          }
        }
      }),
      prisma.teamMember.findMany({
        include: { user: { select: { id: true, name: true, email: true } } }
      })
    ]);

    if (!business) {
      throw new AppError("Business not found", 404, "NOT_FOUND");
    }

    return reply.status(200).send({ business, teamMembers });
  });

  app.patch("/businesses/:id/crm", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdateCrmSchema.parse(request.body);

    const existing = await prisma.business.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Business not found", 404, "NOT_FOUND");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const biz = await tx.business.update({
        where: { id },
        data: {
          ...(body.pipelineStage !== undefined ? { pipelineStage: body.pipelineStage } : {}),
          ...(body.assignedToId === null
            ? { assignedTo: { disconnect: true } }
            : body.assignedToId !== undefined
              ? { assignedTo: { connect: { id: body.assignedToId } } }
              : {})
        }
      });

      if (body.pipelineStage && body.pipelineStage !== existing.pipelineStage) {
        await tx.cRMActivity.create({
          data: {
            businessId: id,
            type: "STAGE_CHANGE",
            summary: `Pipeline stage updated: ${existing.pipelineStage} -> ${body.pipelineStage}`,
            metadata: {
              previousStage: existing.pipelineStage,
              nextStage: body.pipelineStage,
              updatedBy: request.authUser?.name ?? "Operator"
            }
          }
        });
      }

      if (body.assignedToId !== undefined && body.assignedToId !== existing.assignedToId) {
        await tx.cRMActivity.create({
          data: {
            businessId: id,
            type: "ASSIGNMENT",
            summary: body.assignedToId
              ? `Assigned lead to team member (${body.assignedToId})`
              : "Unassigned team member",
            metadata: {
              previousAssignedToId: existing.assignedToId,
              assignedToId: body.assignedToId,
              updatedBy: request.authUser?.name ?? "Operator"
            }
          }
        });
      }

      return biz;
    });

    return reply.status(200).send({ business: updated });
  });

  app.post("/businesses/:id/notes", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = AddNoteSchema.parse(request.body);

    const existing = await prisma.business.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Business not found", 404, "NOT_FOUND");
    }

    const activity = await prisma.cRMActivity.create({
      data: {
        businessId: id,
        type: "NOTE",
        summary: body.note,
        metadata: {
          author: request.authUser?.name ?? "Operator",
          createdAt: new Date().toISOString()
        }
      }
    });

    return reply.status(201).send({ activity });
  });

  app.post("/businesses/:id/follow-ups", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = ScheduleFollowUpSchema.parse(request.body);
    const dueAt = new Date(body.dueAt);
    if (Number.isNaN(dueAt.getTime())) {
      throw new AppError("Invalid follow-up date", 400, "INVALID_DATE");
    }

    const existing = await prisma.business.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Business not found", 404, "NOT_FOUND");
    }

    const task = await prisma.$transaction(async (tx) => {
      const created = await tx.followUpTask.create({
        data: {
          businessId: id,
          title: body.title,
          scheduledFor: dueAt,
          status: "PENDING"
        }
      });

      await tx.cRMActivity.create({
        data: {
          businessId: id,
          type: "FOLLOW_UP_SCHEDULED",
          summary: `Scheduled follow-up: ${body.title} (${dueAt.toLocaleDateString()})`,
          metadata: {
            taskId: created.id,
            channel: body.channel,
            dueAt: dueAt.toISOString(),
            scheduledBy: request.authUser?.name ?? "Operator"
          }
        }
      });

      return created;
    });

    return reply.status(201).send({ task });
  });

  app.patch(
    "/businesses/:id/follow-ups/:taskId",
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const { id, taskId } = request.params as { id: string; taskId: string };
      const body = UpdateFollowUpStatusSchema.parse(request.body);

      const updated = await prisma.$transaction(async (tx) => {
        const task = await tx.followUpTask.update({
          where: { id: taskId },
          data: {
            status: body.status,
            executedAt: body.status === "COMPLETED" ? new Date() : null
          }
        });

        await tx.cRMActivity.create({
          data: {
            businessId: id,
            type: "FOLLOW_UP_UPDATED",
            summary: `Follow-up "${task.title ?? taskId}" marked ${body.status}`,
            metadata: {
              taskId,
              status: body.status,
              updatedBy: request.authUser?.name ?? "Operator"
            }
          }
        });

        return task;
      });

      return reply.status(200).send({ task: updated });
    }
  );

  app.post("/businesses/:id/whatsapp-opt-in", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = WhatsAppConsentSchema.parse(request.body);

    const existing = await prisma.business.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Business not found", 404, "NOT_FOUND");
    }

    if (body.optedIn) {
      if (!isValidPhoneNumber(existing.phone)) {
        throw new AppError(
          "Cannot record WhatsApp opt-in without a valid phone number",
          400,
          "INVALID_PHONE"
        );
      }

      const suppressions = await prisma.suppression.findMany({
        where: { channel: "WHATSAPP" }
      });
      const norm = normalizePhoneForComparison(existing.phone);
      const isSuppressed = suppressions.some(
        (s) =>
          s.value === existing.phone ||
          (norm && normalizePhoneForComparison(s.value) === norm)
      );
      if (isSuppressed) {
        throw new AppError(
          "Cannot opt in a phone number that is on the WhatsApp suppression list",
          400,
          "RECIPIENT_SUPPRESSED"
        );
      }
    }

    const now = new Date();
    const updated = await prisma.business.update({
      where: { id },
      data: {
        whatsappOptIn: body.optedIn,
        consentSource: body.optedIn ? body.consentSource : null,
        consentTimestamp: body.optedIn ? now : null,
        consentRecordedBy: "Operator",
        consentMethod: body.optedIn ? "MANUAL" : "OPT_OUT"
      }
    });

    await prisma.cRMActivity.create({
      data: {
        businessId: id,
        type: "WHATSAPP_CONSENT",
        summary: body.optedIn
          ? `Explicit WhatsApp opt-in recorded (${body.consentSource})`
          : `WhatsApp opt-out recorded (${body.consentSource})`,
        metadata: {
          optedIn: body.optedIn,
          consentSource: body.consentSource,
          recordedAt: new Date().toISOString()
        }
      }
    });

    return reply.status(200).send({
      business: updated,
      consentSource: body.consentSource
    });
  });
}
