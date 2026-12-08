import { Queue } from "bullmq";
import { WEBSITE_AUDIT_QUEUE_NAME } from "@leadflow/shared";
import { redisConnection } from "../lib/redis.js";

export interface WebsiteAuditJobPayload {
  auditId: string;
  businessId: string;
  url: string;
  businessName?: string;
  category?: string;
}

export const websiteAuditQueue = new Queue<WebsiteAuditJobPayload>(WEBSITE_AUDIT_QUEUE_NAME, {
  connection: redisConnection
});

export async function enqueueWebsiteAudit(payload: WebsiteAuditJobPayload) {
  return websiteAuditQueue.add("website-audit", payload, {
    jobId: `audit-${payload.auditId}`,
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 5000
    },
    removeOnComplete: 50,
    removeOnFail: 100
  });
}

export async function getWebsiteAuditQueueStatus() {
  const counts = await websiteAuditQueue.getJobCounts(
    "waiting",
    "active",
    "completed",
    "failed",
    "delayed"
  );
  return {
    queue: WEBSITE_AUDIT_QUEUE_NAME,
    counts
  };
}
