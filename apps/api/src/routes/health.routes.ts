import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { redisConnection } from "../lib/redis.js";
import { requireRole } from "../services/auth.service.js";
import {
  aiAnalysisQueue,
  campaignSendQueue,
  discoveryQueue,
  enrichmentQueue,
  followupQueue,
  outreachDraftQueue,
  selfHostedWaQueue
} from "../lib/queue.js";

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout")), ms))
  ]);
}

async function getLastBackupInfo() {
  const backupDir = path.resolve(process.cwd(), "apps/api/backups");
  try {
    const files = await fs.readdir(backupDir);
    const backups = files.filter((f) => f.startsWith("leadflow-") && (f.endsWith(".json") || f.endsWith(".sql.gz")));
    if (backups.length === 0) return null;
    backups.sort().reverse();
    const latest = backups[0];
    const stat = await fs.stat(path.join(backupDir, latest));
    return {
      filename: latest,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString()
    };
  } catch {
    return null;
  }
}

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async (_request, reply) => {
    let databaseStatus: "connected" | "disconnected" = "disconnected";
    let redisStatus: "connected" | "disconnected" = "disconnected";

    try {
      await withTimeout(prisma.$queryRaw`SELECT 1`, 1000);
      databaseStatus = "connected";
    } catch {
      databaseStatus = "disconnected";
    }

    try {
      if (redisConnection.status === "ready") {
        const pong = await withTimeout(redisConnection.ping(), 1000);
        if (pong === "PONG") {
          redisStatus = "connected";
        }
      }
    } catch {
      redisStatus = "disconnected";
    }

    const healthy = databaseStatus === "connected" && redisStatus === "connected";

    return reply.status(200).send({
      status: healthy ? "ok" : "degraded",
      service: "leadflow-api",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      dependencies: {
        database: databaseStatus,
        redis: redisStatus
      }
    });
  });

  app.get("/health/system", { preHandler: [requireRole("ADMIN")] }, async (_request, reply) => {
    let databaseStatus: "connected" | "disconnected" = "disconnected";
    let redisStatus: "connected" | "disconnected" = "disconnected";

    try {
      await withTimeout(prisma.$queryRaw`SELECT 1`, 1000);
      databaseStatus = "connected";
    } catch {
      databaseStatus = "disconnected";
    }

    try {
      if (redisConnection.status === "ready") {
        const pong = await withTimeout(redisConnection.ping(), 1000);
        if (pong === "PONG") redisStatus = "connected";
      }
    } catch {
      redisStatus = "disconnected";
    }

    const queues = [
      discoveryQueue,
      enrichmentQueue,
      aiAnalysisQueue,
      outreachDraftQueue,
      followupQueue,
      campaignSendQueue,
      selfHostedWaQueue
    ];

    const queueMetrics: Array<{
      name: string;
      waiting: number;
      active: number;
      failed: number;
      delayed: number;
    }> = [];

    for (const q of queues) {
      if (redisStatus !== "connected") {
        queueMetrics.push({ name: q.name, waiting: 0, active: 0, failed: 0, delayed: 0 });
        continue;
      }
      try {
        const counts = await withTimeout(
          q.getJobCounts("waiting", "active", "failed", "delayed"),
          1000
        );
        queueMetrics.push({
          name: q.name,
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          failed: counts.failed ?? 0,
          delayed: counts.delayed ?? 0
        });
      } catch {
        queueMetrics.push({ name: q.name, waiting: 0, active: 0, failed: 0, delayed: 0 });
      }
    }

    const [failedDiscoveryJobs, failedCampaignLeads, waAccounts, lastBackup] = await Promise.all([
      prisma.discoveryJob.count({ where: { status: "FAILED" } }),
      prisma.campaignLead.count({ where: { status: "FAILED" } }),
      prisma.selfHostedWhatsAppAccount.groupBy({
        by: ["status"],
        _count: { id: true }
      }),
      getLastBackupInfo()
    ]);

    const totalFailedQueueJobs = queueMetrics.reduce((sum, q) => sum + q.failed, 0);
    const overallStatus: "healthy" | "warning" | "critical" =
      databaseStatus === "disconnected" || redisStatus === "disconnected"
        ? "critical"
        : totalFailedQueueJobs > 0 || failedDiscoveryJobs > 0 || failedCampaignLeads > 0
          ? "warning"
          : "healthy";

    return reply.status(200).send({
      overallStatus,
      timestamp: new Date().toISOString(),
      dependencies: {
        api: "ok",
        database: databaseStatus,
        redis: redisStatus
      },
      queues: queueMetrics,
      failures: {
        failedDiscoveryJobs,
        failedCampaignLeads,
        totalFailedQueueJobs
      },
      whatsappAccounts: waAccounts.map((a) => ({
        status: a.status,
        count: a._count.id
      })),
      lastBackup
    });
  });
}
