import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import {
  isValidPhoneNumber,
  normalizePhoneForComparison
} from "../utils/whatsapp-filter.js";

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/dashboard/summary", async (_request, reply) => {
    const [
      totalBusinesses,
      cleanedBusinesses,
      withoutWebsite,
      aggScores,
      duplicateRecords,
      invalidRecords,
      optedInCandidates,
      suppressions,
      activeCampaigns,
      messagesSent,
      messagesDelivered,
      messagesFailed,
      pipelineCounts,
      followUpsDue
    ] = await Promise.all([
      prisma.business.count(),
      prisma.business.count({
        where: { cleaningStatus: { in: ["CLEAN_VALID", "VALID_INCOMPLETE"] } }
      }),
      prisma.business.count({ where: { hasWebsite: false } }),
      prisma.business.aggregate({
        _avg: { leadScore: true, dataQualityScore: true }
      }),
      prisma.rawDiscoveryRecord.count({ where: { cleaningStatus: "DUPLICATE" } }),
      prisma.rawDiscoveryRecord.count({ where: { cleaningStatus: "INVALID" } }),
      prisma.business.findMany({
        where: { whatsappOptIn: true },
        select: { id: true, phone: true }
      }),
      prisma.suppression.findMany({
        where: { channel: "WHATSAPP" },
        select: { value: true }
      }),
      prisma.campaign.count({ where: { status: { in: ["SENDING", "PAUSED"] } } }),
      prisma.message.count({ where: { status: { in: ["SENT", "DELIVERED", "READ"] } } }),
      prisma.message.count({ where: { status: { in: ["DELIVERED", "READ"] } } }),
      prisma.message.count({ where: { status: "FAILED" } }),
      prisma.business.groupBy({
        by: ["pipelineStage"],
        _count: { id: true }
      }),
      prisma.followUpTask.count({
        where: { status: "PENDING", scheduledFor: { lte: new Date() } }
      })
    ]);

    const suppressedRaw = new Set(suppressions.map((s) => s.value));
    const suppressedNorm = new Set(
      suppressions.map((s) => normalizePhoneForComparison(s.value)).filter(Boolean)
    );

    let eligibleRecipients = 0;
    for (const b of optedInCandidates) {
      if (!isValidPhoneNumber(b.phone)) continue;
      const norm = normalizePhoneForComparison(b.phone);
      if ((b.phone && suppressedRaw.has(b.phone)) || (norm && suppressedNorm.has(norm))) {
        continue;
      }
      eligibleRecipients += 1;
    }

    const stageMap = new Map<string, number>();
    for (const row of pipelineCounts) {
      stageMap.set(row.pipelineStage, row._count.id);
    }

    const newLeads = stageMap.get("NEW") ?? 0;
    const qualifiedLeads = stageMap.get("QUALIFIED") ?? 0;
    const contactedLeads = stageMap.get("CONTACTED") ?? 0;
    const proposals = stageMap.get("PROPOSAL") ?? 0;
    const wonLeads = stageMap.get("WON") ?? 0;
    const lostLeads = stageMap.get("LOST") ?? 0;
    const conversionRate =
      totalBusinesses > 0 ? Math.round((wonLeads / totalBusinesses) * 1000) / 10 : 0;

    return reply.status(200).send({
      businessStats: {
        totalBusinesses,
        cleanedBusinesses,
        duplicateRecords,
        invalidRecords,
        withoutWebsite,
        averageLeadScore: Math.round(aggScores._avg.leadScore ?? 0),
        averageDataQualityScore: Math.round(aggScores._avg.dataQualityScore ?? 0)
      },
      whatsappStats: {
        optedInBusinesses: optedInCandidates.length,
        eligibleRecipients,
        activeCampaigns,
        messagesSent,
        messagesDelivered,
        messagesFailed
      },
      crmStats: {
        newLeads,
        qualifiedLeads,
        contactedLeads,
        followUpsDue,
        proposals,
        wonLeads,
        lostLeads,
        conversionRate
      }
    });
  });
}
