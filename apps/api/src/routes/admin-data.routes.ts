import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { LocalMediaStorage, mediaFileExists } from "../services/storage/local-storage.service.js";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/error-handler.js";
import { requireAuth, requireRole, safeCompareSecret } from "../services/auth.service.js";
import { sanitizeCsvField } from "../utils/template.js";
import {
  aiAnalysisQueue,
  campaignSendQueue,
  discoveryQueue,
  enrichmentQueue,
  followupQueue,
  outreachDraftQueue,
  selfHostedWaQueue
} from "../lib/queue.js";

const DeleteAllBodySchema = z.object({
  confirmationText: z.string().trim(),
  createBackup: z.boolean().default(true)
});

const ExportQuerySchema = z.object({
  format: z.enum(["csv", "json"]).default("csv"),
  category: z.string().trim().optional().default(""),
  location: z.string().trim().optional().default(""),
  minLeadScore: z.coerce.number().int().min(0).max(100).default(0),
  minQualityScore: z.coerce.number().int().min(0).max(100).default(0),
  websiteStatus: z.enum(["all", "has_website", "no_website"]).default("all"),
  pipelineStage: z.string().trim().optional().default("")
});

const SelectiveDeleteSchema = z.object({
  target: z.enum([
    "selected_businesses",
    "by_category",
    "by_filters",
    "old_discovery",
    "selected_campaigns"
  ]),
  businessIds: z.array(z.string().min(1)).optional(),
  category: z.string().trim().optional(),
  minLeadScore: z.coerce.number().int().min(0).max(100).optional(),
  maxLeadScore: z.coerce.number().int().min(0).max(100).optional(),
  websiteStatus: z.enum(["all", "has_website", "no_website"]).optional(),
  olderThanDays: z.coerce.number().int().min(1).max(3650).optional(),
  campaignIds: z.array(z.string().min(1)).optional(),
  confirmed: z.boolean().optional().default(false)
});

function escapeCsvCell(val: unknown): string {
  const str = val === null || val === undefined ? "" : String(val);
  const safe = sanitizeCsvField(str);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildBusinessExportWhere(q: z.infer<typeof ExportQuerySchema>): Record<string, unknown> {
  const where: Record<string, unknown> = {
    leadScore: { gte: q.minLeadScore },
    dataQualityScore: { gte: q.minQualityScore }
  };
  if (q.category) where.category = q.category;
  if (q.pipelineStage) where.pipelineStage = q.pipelineStage;
  if (q.websiteStatus === "has_website") where.hasWebsite = true;
  else if (q.websiteStatus === "no_website") where.hasWebsite = false;
  if (q.location) {
    where.OR = [
      { city: { contains: q.location, mode: "insensitive" } },
      { state: { contains: q.location, mode: "insensitive" } },
      { address: { contains: q.location, mode: "insensitive" } }
    ];
  }
  return where;
}

function buildSelectiveBusinessWhere(
  body: z.infer<typeof SelectiveDeleteSchema>
): Record<string, unknown> {
  if (body.target === "selected_businesses") {
    return { id: { in: body.businessIds ?? [] } };
  }
  if (body.target === "by_category") {
    return { category: body.category || "__none__" };
  }
  const where: Record<string, unknown> = {};
  if (body.category) where.category = body.category;
  if (body.minLeadScore !== undefined || body.maxLeadScore !== undefined) {
    where.leadScore = {
      ...(body.minLeadScore !== undefined ? { gte: body.minLeadScore } : {}),
      ...(body.maxLeadScore !== undefined ? { lte: body.maxLeadScore } : {})
    };
  }
  if (body.websiteStatus === "has_website") where.hasWebsite = true;
  else if (body.websiteStatus === "no_website") where.hasWebsite = false;
  return where;
}

let deletionInProgress = false;

function assertAdminTokenIfConfigured(headers: Record<string, unknown>): void {
  if (env.ADMIN_ACTION_TOKEN) {
    const provided = String(headers["x-admin-token"] ?? "");
    if (!safeCompareSecret(provided, env.ADMIN_ACTION_TOKEN)) {
      throw new AppError("Invalid administrator token.", 403, "ADMIN_TOKEN_INVALID");
    }
  }
}

export async function getApplicationDataPreview() {
  const [
    businesses,
    businessCategories,
    discoverySearches,
    discoveryJobs,
    discoveryResults,
    rawDiscoveryRecords,
    campaigns,
    campaignLeads,
    messages,
    messageTemplates,
    mediaAssets,
    selfHostedAccounts,
    whatsAppConnections,
    crmActivities,
    optedInBusinesses,
    suppressions,
    outreachDrafts,
    followUpTasks,
    followUpSequences,
    webhookEvents,
    activityLogs,
    aiGenerationLogs,
    businessContacts,
    leadSources
  ] = await Promise.all([
    prisma.business.count(),
    prisma.businessCategory.count(),
    prisma.discoverySearch.count(),
    prisma.discoveryJob.count(),
    prisma.discoveryResult.count(),
    prisma.rawDiscoveryRecord.count(),
    prisma.campaign.count(),
    prisma.campaignLead.count(),
    prisma.message.count(),
    prisma.messageTemplate.count(),
    prisma.mediaAsset.count(),
    prisma.selfHostedWhatsAppAccount.count(),
    prisma.whatsAppConnection.count(),
    prisma.cRMActivity.count(),
    prisma.business.count({ where: { whatsappOptIn: true } }),
    prisma.suppression.count(),
    prisma.outreachDraft.count(),
    prisma.followUpTask.count(),
    prisma.followUpSequence.count(),
    prisma.webhookEvent.count(),
    prisma.activityLog.count(),
    prisma.aIGenerationLog.count(),
    prisma.businessContact.count(),
    prisma.leadSource.count()
  ]);

  const otherRelatedRecords =
    discoveryJobs +
    discoveryResults +
    campaignLeads +
    outreachDrafts +
    followUpTasks +
    followUpSequences +
    webhookEvents +
    activityLogs +
    aiGenerationLogs +
    businessContacts +
    leadSources;

  const counts = {
    businesses,
    businessCategories,
    discoverySearches,
    rawDiscoveryRecords,
    campaigns,
    campaignMessages: messages,
    messageTemplates,
    mediaAssets,
    whatsAppAccounts: selfHostedAccounts + whatsAppConnections,
    crmActivities,
    consentRecords: optedInBusinesses + suppressions,
    otherRelatedRecords
  };

  const totalRecords =
    businesses +
    businessCategories +
    discoverySearches +
    rawDiscoveryRecords +
    campaigns +
    messages +
    messageTemplates +
    mediaAssets +
    selfHostedAccounts +
    whatsAppConnections +
    crmActivities +
    suppressions +
    otherRelatedRecords;

  return { counts, totalRecords };
}

export async function createDatabaseBackup(): Promise<{
  backupId: string;
  filename: string;
  sizeBytes: number;
  uploadsCount: number;
  createdAt: string;
}> {
  const backupId = `backup-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const filename = `leadflow-${backupId}.json`;
  const backupDir = path.resolve(process.cwd(), "apps/api/backups");
  await fs.mkdir(backupDir, { recursive: true });

  const [
    businessCategories,
    businesses,
    businessContacts,
    leadSources,
    discoverySearches,
    discoveryJobs,
    discoveryResults,
    rawDiscoveryRecords,
    messageTemplates,
    campaigns,
    campaignLeads,
    messages,
    followUpSequences,
    followUpTasks,
    mediaAssets,
    crmActivities,
    suppressions,
    webhookEvents,
    activityLogs,
    outreachDrafts,
    aiGenerationLogs
  ] = await Promise.all([
    prisma.businessCategory.findMany(),
    prisma.business.findMany(),
    prisma.businessContact.findMany(),
    prisma.leadSource.findMany(),
    prisma.discoverySearch.findMany(),
    prisma.discoveryJob.findMany(),
    prisma.discoveryResult.findMany(),
    prisma.rawDiscoveryRecord.findMany(),
    prisma.messageTemplate.findMany(),
    prisma.campaign.findMany(),
    prisma.campaignLead.findMany(),
    prisma.message.findMany(),
    prisma.followUpSequence.findMany(),
    prisma.followUpTask.findMany(),
    prisma.mediaAsset.findMany(),
    prisma.cRMActivity.findMany(),
    prisma.suppression.findMany(),
    prisma.webhookEvent.findMany(),
    prisma.activityLog.findMany(),
    prisma.outreachDraft.findMany(),
    prisma.aIGenerationLog.findMany()
  ]);

  const createdAt = new Date().toISOString();
  const payload = JSON.stringify({
    backupId,
    createdAt,
    tables: {
      businessCategories,
      businesses,
      businessContacts,
      leadSources,
      discoverySearches,
      discoveryJobs,
      discoveryResults,
      rawDiscoveryRecords,
      messageTemplates,
      campaigns,
      campaignLeads,
      messages,
      followUpSequences,
      followUpTasks,
      mediaAssets,
      crmActivities,
      suppressions,
      webhookEvents,
      activityLogs,
      outreachDrafts,
      aiGenerationLogs
    }
  });

  const filePath = path.join(backupDir, filename);
  await fs.writeFile(filePath, payload, "utf8");
  const stat = await fs.stat(filePath);

  const uploadDir = new LocalMediaStorage().uploadDir;
  const uploadsBackupDir = path.join(backupDir, `${backupId}-uploads`);
  let uploadsCount = 0;
  try {
    const entries = await fs.readdir(uploadDir, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile());
    if (files.length > 0) {
      await fs.mkdir(uploadsBackupDir, { recursive: true });
      for (const f of files) {
        await fs.copyFile(path.join(uploadDir, f.name), path.join(uploadsBackupDir, f.name));
        uploadsCount += 1;
      }
    }
  } catch {
    // Upload dir may not exist yet
  }

  return {
    backupId,
    filename,
    sizeBytes: stat.size,
    uploadsCount,
    createdAt
  };
}

export async function restoreDatabaseBackup(backupId: string): Promise<{
  restoredMediaCount: number;
  missingMediaKeys: string[];
}> {
  const backupDir = path.resolve(process.cwd(), "apps/api/backups");
  const filePath = path.join(backupDir, `leadflow-${backupId}.json`);
  const raw = await fs.readFile(filePath, "utf8");
  const parsed = JSON.parse(raw) as {
    data?: { mediaAssets?: Array<{ id: string; title: string; type: "IMAGE" | "VIDEO" | "DOCUMENT"; url: string; storageKey?: string | null; fileName?: string | null; mimeType?: string | null; sizeBytes?: number | null }> };
  };

  const uploadDir = new LocalMediaStorage().uploadDir;
  const uploadsBackupDir = path.join(backupDir, `${backupId}-uploads`);
  await fs.mkdir(uploadDir, { recursive: true });
  try {
    const entries = await fs.readdir(uploadsBackupDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile()) {
        await fs.copyFile(path.join(uploadsBackupDir, entry.name), path.join(uploadDir, entry.name));
      }
    }
  } catch {
    // No uploads in backup
  }

  const assets = parsed.data?.mediaAssets ?? [];
  for (const a of assets) {
    await prisma.mediaAsset.upsert({
      where: { id: a.id },
      update: {
        title: a.title,
        type: a.type,
        url: a.url,
        storageKey: a.storageKey ?? null,
        fileName: a.fileName ?? null,
        mimeType: a.mimeType ?? null,
        sizeBytes: a.sizeBytes ?? null
      },
      create: {
        id: a.id,
        title: a.title,
        type: a.type,
        url: a.url,
        storageKey: a.storageKey ?? null,
        fileName: a.fileName ?? null,
        mimeType: a.mimeType ?? null,
        sizeBytes: a.sizeBytes ?? null
      }
    });
  }

  const missingMediaKeys = assets
    .filter((a) => a.storageKey && !mediaFileExists(a.storageKey))
    .map((a) => a.storageKey!);

  return {
    restoredMediaCount: assets.length,
    missingMediaKeys
  };
}

async function clearBullMqQueues(): Promise<string[]> {
  const queues = [
    discoveryQueue,
    enrichmentQueue,
    aiAnalysisQueue,
    outreachDraftQueue,
    followupQueue,
    campaignSendQueue,
    selfHostedWaQueue
  ];

  const cleared: string[] = [];
  for (const queue of queues) {
    try {
      await queue.drain(true);
      await queue.clean(0, 1000, "completed");
      await queue.clean(0, 1000, "failed");
      await queue.clean(0, 1000, "delayed");
      await queue.clean(0, 1000, "wait");
      cleared.push(queue.name);
    } catch {
      // Queue cleanup best-effort when Redis is offline during tests
    }
  }
  return cleared;
}

export async function adminDataRoutes(app: FastifyInstance): Promise<void> {
  const requireAdmin = requireRole("ADMIN");

  app.get("/admin/data-preview", { preHandler: [requireAdmin] }, async (_request, reply) => {
    const [preview, recentAdminActivity] = await Promise.all([
      getApplicationDataPreview(),
      prisma.activityLog.findMany({
        where: {
          action: { in: ["DATA_EXPORTED", "SELECTIVE_DATA_DELETED", "ALL_DATA_DELETED"] }
        },
        orderBy: { createdAt: "desc" },
        take: 10
      })
    ]);
    return reply.status(200).send({ ...preview, recentAdminActivity });
  });

  app.get("/admin/export", { preHandler: [requireAuth] }, async (request, reply) => {
    const query = ExportQuerySchema.parse(request.query ?? {});
    const where = buildBusinessExportWhere(query);
    const BATCH = 500;
    const rows: Array<Record<string, unknown>> = [];
    let skip = 0;

    while (true) {
      const batch = await prisma.business.findMany({
        where: where as never,
        select: {
          name: true,
          phone: true,
          email: true,
          website: true,
          address: true,
          city: true,
          state: true,
          country: true,
          category: true,
          leadScore: true,
          dataQualityScore: true,
          pipelineStage: true,
          whatsappOptIn: true,
          source: true
        },
        orderBy: [{ leadScore: "desc" }, { id: "asc" }],
        skip,
        take: BATCH
      });
      rows.push(...batch);
      if (batch.length < BATCH) break;
      skip += BATCH;
    }

    await prisma.activityLog.create({
      data: {
        action: "DATA_EXPORTED",
        entity: "Business",
        metadata: {
          format: query.format,
          exportedCount: rows.length,
          exportedBy: request.authUser?.email ?? "Operator"
        }
      }
    });

    if (query.format === "json") {
      reply.header("Content-Type", "application/json; charset=utf-8");
      reply.header("Content-Disposition", 'attachment; filename="leadflow-businesses.json"');
      return reply.status(200).send({ count: rows.length, businesses: rows });
    }

    const headers = [
      "name",
      "phone",
      "email",
      "website",
      "address",
      "city",
      "state",
      "country",
      "category",
      "leadScore",
      "dataQualityScore",
      "pipelineStage",
      "whatsappOptIn",
      "source"
    ];
    const csvLines = [
      headers.join(","),
      ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(","))
    ];

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", 'attachment; filename="leadflow-businesses.csv"');
    return reply.status(200).send(csvLines.join("\n"));
  });

  app.post(
    "/admin/selective-delete/preview",
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const body = SelectiveDeleteSchema.parse(request.body);
      let affectedCount = 0;

      if (body.target === "old_discovery") {
        const cutoff = new Date(Date.now() - (body.olderThanDays ?? 30) * 86_400_000);
        affectedCount = await prisma.discoverySearch.count({
          where: { createdAt: { lt: cutoff } }
        });
      } else if (body.target === "selected_campaigns") {
        affectedCount = await prisma.campaign.count({
          where: { id: { in: body.campaignIds ?? [] } }
        });
      } else {
        const where = buildSelectiveBusinessWhere(body);
        affectedCount = await prisma.business.count({ where: where as never });
      }

      return reply.status(200).send({ target: body.target, affectedCount });
    }
  );

  app.post(
    "/admin/selective-delete",
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const body = SelectiveDeleteSchema.parse(request.body);
      if (!body.confirmed) {
        throw new AppError(
          "Explicit confirmation is required before deleting selected records.",
          400,
          "CONFIRMATION_REQUIRED"
        );
      }

      let deletedCount = 0;
      if (body.target === "old_discovery") {
        const cutoff = new Date(Date.now() - (body.olderThanDays ?? 30) * 86_400_000);
        deletedCount = await prisma.$transaction(async (tx) => {
          const oldSearches = await tx.discoverySearch.findMany({
            where: { createdAt: { lt: cutoff } },
            select: { id: true }
          });
          const ids = oldSearches.map((s) => s.id);
          if (ids.length === 0) return 0;
          await tx.rawDiscoveryRecord.deleteMany({ where: { searchId: { in: ids } } });
          await tx.discoveryResult.deleteMany({ where: { searchId: { in: ids } } });
          await tx.discoveryJob.deleteMany({ where: { searchId: { in: ids } } });
          const res = await tx.discoverySearch.deleteMany({ where: { id: { in: ids } } });
          return res.count;
        });
      } else if (body.target === "selected_campaigns") {
        const ids = body.campaignIds ?? [];
        deletedCount = await prisma.$transaction(async (tx) => {
          if (ids.length === 0) return 0;
          await tx.campaignLead.deleteMany({ where: { campaignId: { in: ids } } });
          const res = await tx.campaign.deleteMany({ where: { id: { in: ids } } });
          return res.count;
        });
      } else {
        const where = buildSelectiveBusinessWhere(body);
        deletedCount = await prisma.$transaction(async (tx) => {
          const matched = await tx.business.findMany({
            where: where as never,
            select: { id: true }
          });
          const ids = matched.map((b) => b.id);
          if (ids.length === 0) return 0;
          await tx.cRMActivity.deleteMany({ where: { businessId: { in: ids } } });
          await tx.followUpTask.deleteMany({ where: { businessId: { in: ids } } });
          await tx.outreachDraft.deleteMany({ where: { businessId: { in: ids } } });
          await tx.message.deleteMany({ where: { businessId: { in: ids } } });
          await tx.campaignLead.deleteMany({ where: { businessId: { in: ids } } });
          await tx.discoveryResult.deleteMany({ where: { businessId: { in: ids } } });
          await tx.rawDiscoveryRecord.deleteMany({ where: { businessId: { in: ids } } });
          await tx.leadSource.deleteMany({ where: { businessId: { in: ids } } });
          await tx.businessContact.deleteMany({ where: { businessId: { in: ids } } });
          const res = await tx.business.deleteMany({ where: { id: { in: ids } } });
          return res.count;
        });
      }

      await prisma.activityLog.create({
        data: {
          action: "SELECTIVE_DATA_DELETED",
          entity: body.target,
          metadata: {
            deletedCount,
            target: body.target,
            deletedBy: request.authUser?.email ?? "Admin"
          }
        }
      });

      return reply.status(200).send({ deleted: true, target: body.target, deletedCount });
    }
  );

  app.post("/admin/delete-all-data", { preHandler: [requireAdmin] }, async (request, reply) => {
    assertAdminTokenIfConfigured(request.headers as Record<string, unknown>);

    const body = DeleteAllBodySchema.parse(request.body);
    if (body.confirmationText !== "DELETE ALL DATA") {
      throw new AppError(
        'Confirmation phrase must be exactly "DELETE ALL DATA".',
        400,
        "CONFIRMATION_MISMATCH"
      );
    }

    if (deletionInProgress) {
      throw new AppError(
        "A database deletion operation is already in progress.",
        409,
        "DELETION_IN_PROGRESS"
      );
    }

    deletionInProgress = true;
    try {
      let backup: Awaited<ReturnType<typeof createDatabaseBackup>> | null = null;
      if (body.createBackup) {
        try {
          backup = await createDatabaseBackup();
        } catch {
          throw new AppError(
            "Pre-deletion backup failed. Aborting deletion to protect data.",
            500,
            "BACKUP_FAILED"
          );
        }
      }

      const deletedCounts = await prisma.$transaction(async (tx) => {
        const aiGenerationLogs = (await tx.aIGenerationLog.deleteMany()).count;
        const activityLogs = (await tx.activityLog.deleteMany()).count;
        const webhookEvents = (await tx.webhookEvent.deleteMany()).count;
        const crmActivities = (await tx.cRMActivity.deleteMany()).count;
        const outreachDrafts = (await tx.outreachDraft.deleteMany()).count;
        const followUpTasks = (await tx.followUpTask.deleteMany()).count;
        const followUpSequences = (await tx.followUpSequence.deleteMany()).count;
        const messages = (await tx.message.deleteMany()).count;
        const campaignLeads = (await tx.campaignLead.deleteMany()).count;
        const campaigns = (await tx.campaign.deleteMany()).count;
        const messageTemplates = (await tx.messageTemplate.deleteMany()).count;
        const mediaRows = await tx.mediaAsset.findMany({ select: { storageKey: true } });
        const mediaAssets = (await tx.mediaAsset.deleteMany()).count;
        const storage = new LocalMediaStorage();
        for (const row of mediaRows) {
          if (row.storageKey) await storage.deleteFile(row.storageKey);
        }
        const discoveryResults = (await tx.discoveryResult.deleteMany()).count;
        const discoveryJobs = (await tx.discoveryJob.deleteMany()).count;
        const rawDiscoveryRecords = (await tx.rawDiscoveryRecord.deleteMany()).count;
        const discoverySearches = (await tx.discoverySearch.deleteMany()).count;
        const leadSources = (await tx.leadSource.deleteMany()).count;
        const businessContacts = (await tx.businessContact.deleteMany()).count;
        const businesses = (await tx.business.deleteMany()).count;
        const businessCategories = (await tx.businessCategory.deleteMany()).count;
        const suppressions = (await tx.suppression.deleteMany()).count;
        const selfHostedWhatsAppAccounts = (await tx.selfHostedWhatsAppAccount.deleteMany()).count;
        const whatsAppConnections = (await tx.whatsAppConnection.deleteMany()).count;

        return {
          businesses,
          businessCategories,
          discoverySearches,
          rawDiscoveryRecords,
          campaigns,
          campaignMessages: messages,
          messageTemplates,
          mediaAssets,
          whatsAppAccounts: selfHostedWhatsAppAccounts + whatsAppConnections,
          crmActivities,
          suppressions,
          otherRelatedRecords:
            aiGenerationLogs +
            activityLogs +
            webhookEvents +
            outreachDrafts +
            followUpTasks +
            followUpSequences +
            campaignLeads +
            discoveryResults +
            discoveryJobs +
            leadSources +
            businessContacts
        };
      });

      const totalDeleted = Object.values(deletedCounts).reduce((sum, n) => sum + n, 0);
      const queuesCleared = await clearBullMqQueues();

      return reply.status(200).send({
        deleted: true,
        backup,
        deletedCounts,
        totalDeleted,
        queuesCleared
      });
    } finally {
      deletionInProgress = false;
    }
  });
}
