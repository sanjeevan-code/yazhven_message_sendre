import { Queue } from "bullmq";
import { SMART_ENRICHMENT_QUEUE_NAME } from "@leadflow/shared";
import { redisConnection } from "../lib/redis.js";

export interface SmartEnrichmentJobPayload {
  enrichmentJobId: string;
  businessId: string;
}

export const smartEnrichmentQueue = new Queue<SmartEnrichmentJobPayload>(
  SMART_ENRICHMENT_QUEUE_NAME,
  {
    connection: redisConnection
  }
);

export async function enqueueSmartEnrichment(payload: SmartEnrichmentJobPayload) {
  return smartEnrichmentQueue.add("smart-enrichment", payload, {
    jobId: `enrich-${payload.enrichmentJobId}`,
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 5000
    },
    removeOnComplete: 50,
    removeOnFail: 100
  });
}
