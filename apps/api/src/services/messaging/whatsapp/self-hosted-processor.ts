import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DelayedError, type Job } from "bullmq";
import { prisma } from "@leadflow/database";
import { env } from "../../../config/env.js";
import { ExperimentalLinkedDeviceAdapter } from "./experimental-linked.adapter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../../../..");
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

function resolveUploadDir(): string {
  return path.isAbsolute(env.UPLOAD_DIR) ? env.UPLOAD_DIR : path.resolve(REPO_ROOT, env.UPLOAD_DIR);
}

export interface SelfHostedWaJobData {
  action?: "connect" | "disconnect" | "send";
  accountId: string;
  businessId?: string;
  to?: string;
  type?: "text" | "image" | "video" | "document";
  text?: string;
  mediaAssetId?: string;
  idempotencyKey?: string;
  campaignId?: string;
  campaignLeadId?: string;
}

export async function restoreConnectedWhatsAppAccounts(
  adapter: ExperimentalLinkedDeviceAdapter
): Promise<void> {
  const connected = await prisma.selfHostedWhatsAppAccount.findMany({
    where: { status: "CONNECTED" },
    select: { id: true }
  });
  for (const acc of connected) {
    await adapter.connect(acc.id).catch(() => {});
  }
}

export interface RedisLockClient {
  set(key: string, value: string, px: "PX", ttlMs: number, nx: "NX"): Promise<"OK" | null>;
  del(key: string): Promise<number>;
}

async function markCampaignOutcome(params: {
  campaignId?: string;
  campaignLeadId?: string;
  status: "SENT" | "FAILED" | "CANCELLED";
  error?: string | null;
}) {
  if (params.campaignLeadId) {
    await prisma.campaignLead.update({
      where: { id: params.campaignLeadId },
      data: {
        status: params.status,
        sentAt: params.status === "SENT" ? new Date() : undefined,
        error: params.error ?? null
      }
    });
  }

  if (params.campaignId && (params.status === "SENT" || params.status === "FAILED")) {
    const updated = await prisma.campaign.update({
      where: { id: params.campaignId },
      data:
        params.status === "SENT"
          ? { sentCount: { increment: 1 } }
          : { failedCount: { increment: 1 } }
    });
    if (updated.sentCount + updated.failedCount >= updated.totalLeads && updated.status === "SENDING") {
      await prisma.campaign.update({
        where: { id: params.campaignId },
        data: { status: "COMPLETED", completedAt: new Date() }
      });
    }
  }
}

export async function executeSelfHostedWaJob(
  job: Pick<Job<SelfHostedWaJobData>, "id" | "data" | "moveToDelayed">,
  deps: {
    redis: RedisLockClient;
    adapter?: Pick<
      ExperimentalLinkedDeviceAdapter,
      "sendText" | "sendImage" | "sendVideo" | "sendDocument"
    > & Partial<Pick<ExperimentalLinkedDeviceAdapter, "connect" | "disconnect">>;
    token?: string;
  }
): Promise<void> {
  const {
    action = "send",
    accountId,
    businessId = "",
    to = "",
    type = "text",
    text = "",
    mediaAssetId,
    idempotencyKey = "",
    campaignId,
    campaignLeadId
  } = job.data;

  if (action === "connect") {
    if (deps.adapter?.connect) {
      await deps.adapter.connect(accountId);
    } else {
      await new ExperimentalLinkedDeviceAdapter().connect(accountId);
    }
    return;
  }

  if (action === "disconnect") {
    if (deps.adapter?.disconnect) {
      await deps.adapter.disconnect(accountId);
    } else {
      await new ExperimentalLinkedDeviceAdapter().disconnect(accountId);
    }
    return;
  }
  const adapter = deps.adapter ?? new ExperimentalLinkedDeviceAdapter();

  // 1. Idempotency protection
  const existing = await prisma.message.findUnique({ where: { idempotencyKey } });
  if (existing && existing.status === "SENT") {
    return;
  }

  // 2. Unified campaign pause / cancel enforcement
  if (campaignId) {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { status: true }
    });
    if (!campaign || campaign.status === "CANCELLED") {
      await prisma.message.upsert({
        where: { idempotencyKey },
        update: { status: "CANCELLED", error: "Campaign cancelled" },
        create: {
          businessId,
          channel: "WHATSAPP",
          recipientAddress: to,
          body: text,
          status: "CANCELLED",
          provider: "experimental-linked-device",
          idempotencyKey,
          error: "Campaign cancelled"
        }
      });
      await markCampaignOutcome({ campaignId, campaignLeadId, status: "CANCELLED", error: "Campaign cancelled" });
      return;
    }
    if (campaign.status === "PAUSED") {
      await job.moveToDelayed(Date.now() + 10_000, deps.token);
      throw new DelayedError();
    }
  }

  // 3. Explicit WhatsApp opt-in & suppression enforcement
  const biz = await prisma.business.findUnique({ where: { id: businessId } });
  if (!biz || !biz.whatsappOptIn) {
    const errMsg = "Recipient missing WhatsApp opt-in consent";
    await prisma.message.upsert({
      where: { idempotencyKey },
      update: { status: "FAILED", error: errMsg },
      create: {
        businessId,
        channel: "WHATSAPP",
        recipientAddress: to,
        body: text,
        status: "FAILED",
        provider: "experimental-linked-device",
        idempotencyKey,
        error: errMsg
      }
    });
    await markCampaignOutcome({ campaignId, campaignLeadId, status: "FAILED", error: errMsg });
    return;
  }

  const suppressed = await prisma.suppression.findUnique({
    where: { channel_value: { channel: "WHATSAPP", value: to } }
  });
  if (suppressed) {
    const errMsg = "Recipient on suppression list";
    await prisma.message.upsert({
      where: { idempotencyKey },
      update: { status: "CANCELLED", error: errMsg },
      create: {
        businessId,
        channel: "WHATSAPP",
        recipientAddress: to,
        body: text,
        status: "CANCELLED",
        provider: "experimental-linked-device",
        idempotencyKey,
        error: errMsg
      }
    });
    await markCampaignOutcome({ campaignId, campaignLeadId, status: "CANCELLED", error: errMsg });
    return;
  }

  // 3b. Valid WhatsApp-capable E.164 number check
  if (!/^\+[1-9]\d{7,14}$/.test(to) || (to.startsWith("+91") && !/^\+91[6-9]\d{9}$/.test(to))) {
    if (campaignLeadId) {
      await prisma.campaignLead.update({
        where: { id: campaignLeadId },
        data: { status: "SKIPPED", error: "NOT_WHATSAPP_CAPABLE" }
      });
      return;
    }
    throw new Error("NOT_WHATSAPP_CAPABLE: Only Indian mobile numbers (+91[6-9]xxxxxxxxx) are supported");
  }

  // 3c. Cross-campaign / direct-send 30-day cooldown check
  const cooldownCutoff = new Date(
    Date.now() - env.CROSS_CAMPAIGN_COOLDOWN_DAYS * 24 * 60 * 60 * 1000
  );
  const recentlyContacted = await prisma.message.findFirst({
    where: {
      recipientAddress: to,
      status: { in: ["SENT", "DELIVERED", "READ"] },
      createdAt: { gte: cooldownCutoff },
      ...(campaignLeadId ? { campaignLeadId: { not: campaignLeadId } } : {})
    },
    select: { id: true }
  });
  if (recentlyContacted) {
    if (campaignLeadId) {
      await prisma.campaignLead.update({
        where: { id: campaignLeadId },
        data: { status: "SKIPPED", error: "ALREADY_CONTACTED" }
      });
      return;
    }
    throw new Error("ALREADY_CONTACTED: Recipient was already contacted within the cooldown window");
  }

  // 4. Verify WhatsApp account is CONNECTED before acquiring lock & sending
  const account = await prisma.selfHostedWhatsAppAccount.findUnique({
    where: { id: accountId },
    select: { id: true, status: true }
  });
  if (!account || account.status !== "CONNECTED") {
    const errMsg = `WhatsApp account is not connected (${account?.status ?? "NOT_FOUND"})`;
    await prisma.message.upsert({
      where: { idempotencyKey },
      update: { status: "FAILED", error: errMsg },
      create: {
        businessId,
        channel: "WHATSAPP",
        recipientAddress: to,
        body: text,
        status: "FAILED",
        provider: "experimental-linked-device",
        idempotencyKey,
        error: errMsg
      }
    });
    await markCampaignOutcome({ campaignId, campaignLeadId, status: "FAILED", error: errMsg });
    return;
  }

  // 5. Per-account sequential lock in Redis (delay without consuming retries on contention)
  const lockKey = `wa:acct-lock:${accountId}`;
  const acquired = await deps.redis.set(lockKey, job.id ?? idempotencyKey, "PX", 65000, "NX");
  if (!acquired) {
    await job.moveToDelayed(Date.now() + 3000, deps.token);
    throw new DelayedError();
  }

  try {
    const dbMessageType =
      type === "image"
        ? "IMAGE"
        : type === "video"
          ? "VIDEO"
          : type === "document"
            ? "DOCUMENT"
            : "TEXT";

    let mediaPath: string | undefined;
    let mediaFileName: string | undefined;
    if (type !== "text") {
      const asset = mediaAssetId
        ? await prisma.mediaAsset.findUnique({ where: { id: mediaAssetId } })
        : null;
      if (asset?.storageKey) {
        const candidatePath = path.resolve(resolveUploadDir(), path.basename(asset.storageKey));
        try {
          const stat = fs.statSync(candidatePath);
          if (stat.isFile() && stat.size > 0 && stat.size <= MAX_MEDIA_BYTES) {
            fs.accessSync(candidatePath, fs.constants.R_OK);
            mediaPath = candidatePath;
            mediaFileName = asset.fileName ?? undefined;
          }
        } catch {
          mediaPath = undefined;
        }
      }

      if (!mediaPath) {
        await prisma.message.upsert({
          where: { idempotencyKey },
          update: {
            status: "FAILED",
            messageType: dbMessageType,
            error: "MEDIA_NOT_FOUND",
            sentAt: null
          },
          create: {
            businessId,
            channel: "WHATSAPP",
            messageType: dbMessageType,
            recipientAddress: to,
            body: text,
            status: "FAILED",
            provider: "experimental-linked-device",
            idempotencyKey,
            campaignLeadId,
            error: "MEDIA_NOT_FOUND",
            sentAt: null
          }
        });
        if (campaignLeadId) {
          await prisma.campaignLead.update({
            where: { id: campaignLeadId },
            data: { status: "FAILED", error: "MEDIA_NOT_FOUND", retryCount: { increment: 1 } }
          });
        }
        if (campaignId) {
          await prisma.campaign.update({
            where: { id: campaignId },
            data: { failedCount: { increment: 1 } }
          });
        }
        return;
      }
    }

    let result;
    if (type === "image" && mediaPath) {
      result = await adapter.sendImage(accountId, to, mediaPath, text);
    } else if (type === "video" && mediaPath) {
      result = await adapter.sendVideo(accountId, to, mediaPath, text);
    } else if (type === "document" && mediaPath) {
      result = await adapter.sendDocument(accountId, to, mediaPath, mediaFileName, text);
    } else {
      result = await adapter.sendText(accountId, to, text);
    }

    const finalMessageStatus = result.success ? "SENT" : "FAILED";
    const finalError = result.skipped ? (result.errorCode ?? "NOT_ON_WHATSAPP") : (result.errorMessage ?? null);

    await prisma.message.upsert({
      where: { idempotencyKey },
      update: {
        status: finalMessageStatus,
        messageType: dbMessageType,
        providerMessageId: result.providerMessageId,
        error: finalError,
        sentAt: result.success ? new Date() : null
      },
      create: {
        businessId,
        channel: "WHATSAPP",
        messageType: dbMessageType,
        recipientAddress: to,
        body: text,
        status: finalMessageStatus,
        provider: "experimental-linked-device",
        providerMessageId: result.providerMessageId,
        idempotencyKey,
        error: finalError,
        sentAt: result.success ? new Date() : null
      }
    });

    await markCampaignOutcome({
      campaignId,
      campaignLeadId,
      status: result.success ? "SENT" : "FAILED",
      error: finalError
    });

    // Never retry AMBIGUOUS_TIMEOUT automatically; only retry confirmed TRANSIENT_FAILURE
    if (!result.success && result.errorCode === "TRANSIENT_FAILURE") {
      throw new Error(result.errorMessage ?? "Transient failure");
    }
  } finally {
    await deps.redis.del(lockKey);
  }
}
