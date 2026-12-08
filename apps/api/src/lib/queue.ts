import { Queue } from "bullmq";
import {
  AI_ANALYSIS_QUEUE_NAME,
  CAMPAIGN_SEND_QUEUE_NAME,
  DISCOVERY_QUEUE_NAME,
  ENRICHMENT_QUEUE_NAME,
  FOLLOWUP_QUEUE_NAME,
  OUTREACH_DRAFT_QUEUE_NAME,
  SELF_HOSTED_WA_QUEUE_NAME,
  type DiscoveryJobPayload
} from "@leadflow/shared";
import { redisConnection } from "./redis.js";

const DEFAULT_JOB_OPTS = {
  attempts: 2,
  backoff: { type: "exponential" as const, delay: 3000 },
  removeOnComplete: { age: 3600 * 24, count: 500 },
  removeOnFail: { age: 3600 * 24 * 7, count: 500 }
};

export const discoveryQueue = new Queue<DiscoveryJobPayload>(DISCOVERY_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: DEFAULT_JOB_OPTS
});

export const enrichmentQueue = new Queue<{ businessId: string; searchId?: string }>(
  ENRICHMENT_QUEUE_NAME,
  {
    connection: redisConnection,
    defaultJobOptions: DEFAULT_JOB_OPTS
  }
);

export const aiAnalysisQueue = new Queue<{ businessId: string }>(AI_ANALYSIS_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: { ...DEFAULT_JOB_OPTS, attempts: 1 }
});

export const outreachDraftQueue = new Queue<{
  businessId: string;
  channel?: "WHATSAPP" | "EMAIL";
  language?: "English" | "Tamil";
}>(OUTREACH_DRAFT_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: { ...DEFAULT_JOB_OPTS, attempts: 1 }
});

export const followupQueue = new Queue<{ taskId: string }>(FOLLOWUP_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: DEFAULT_JOB_OPTS
});

export const campaignSendQueue = new Queue<{ campaignLeadId: string }>(
  CAMPAIGN_SEND_QUEUE_NAME,
  {
    connection: redisConnection,
    defaultJobOptions: DEFAULT_JOB_OPTS
  }
);

export interface SelfHostedWaJobPayload {
  accountId: string;
  businessId: string;
  to: string;
  type: "text" | "image" | "video" | "document";
  text: string;
  mediaAssetId?: string;
  idempotencyKey: string;
  campaignId?: string;
  campaignLeadId?: string;
}

export const selfHostedWaQueue = new Queue<SelfHostedWaJobPayload>(SELF_HOSTED_WA_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 4000 },
    removeOnComplete: { age: 3600 * 24, count: 500 },
    removeOnFail: { age: 3600 * 24 * 7, count: 500 }
  }
});
