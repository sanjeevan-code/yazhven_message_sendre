import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Job } from "bullmq";
import { prisma } from "@leadflow/database";
import { env } from "../config/env.js";
import {
  executeSelfHostedWaJob,
  type SelfHostedWaJobData
} from "../services/messaging/whatsapp/self-hosted-processor.js";

function createFakeRedis() {
  return {
    set: vi.fn().mockResolvedValue("OK"),
    del: vi.fn().mockResolvedValue(1)
  };
}

describe("Campaign media sending via self-hosted WhatsApp", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "leadflow-media-test-"));

  beforeEach(() => {
    vi.restoreAllMocks();
    env.UPLOAD_DIR = tmpDir;
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.message, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.campaign, "findUnique").mockResolvedValue({ status: "RUNNING" } as never);
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({ whatsappOptIn: true } as never);
    vi.spyOn(prisma.suppression, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acc-1",
      status: "CONNECTED"
    } as never);
  });

  it("sends image with caption and stores messageType=IMAGE", async () => {
    const imgFile = "test-image.png";
    fs.writeFileSync(path.join(tmpDir, imgFile), Buffer.from("fake-png-bytes"));

    vi.spyOn(prisma.mediaAsset, "findUnique").mockResolvedValue({
      id: "asset-1",
      storageKey: imgFile,
      fileName: "promo.png",
      type: "IMAGE"
    } as never);
    const upsertSpy = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaignLead, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaign, "update").mockResolvedValue({} as never);

    const adapter = {
      sendImage: vi.fn().mockResolvedValue({ success: true, providerMessageId: "msg-img-1" }),
      sendVideo: vi.fn(),
      sendDocument: vi.fn(),
      sendText: vi.fn()
    };

    await executeSelfHostedWaJob(
      {
        id: "job-img",
        data: {
          action: "send",
          accountId: "acc-1",
          businessId: "biz-1",
          to: "+919876543210",
          type: "image",
          text: "Hello Acme Corp",
          mediaAssetId: "asset-1",
          campaignId: "camp-1",
          campaignLeadId: "lead-1",
          idempotencyKey: "idem-img-1"
        },
        moveToDelayed: vi.fn()
      } as unknown as Job<SelfHostedWaJobData>,
      { redis: createFakeRedis(), adapter: adapter as never }
    );

    expect(adapter.sendImage).toHaveBeenCalledWith(
      "acc-1",
      "+919876543210",
      path.join(tmpDir, imgFile),
      "Hello Acme Corp"
    );
    expect(adapter.sendText).not.toHaveBeenCalled();
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ messageType: "IMAGE", status: "SENT" })
      })
    );
  });

  it("marks Message and CampaignLead FAILED with MEDIA_NOT_FOUND when file is missing", async () => {
    vi.spyOn(prisma.mediaAsset, "findUnique").mockResolvedValue({
      id: "asset-missing",
      storageKey: "does-not-exist.png",
      fileName: "missing.png",
      type: "IMAGE"
    } as never);
    const upsertSpy = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    const leadUpdateSpy = vi.spyOn(prisma.campaignLead, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaign, "update").mockResolvedValue({} as never);

    const adapter = {
      sendImage: vi.fn(),
      sendText: vi.fn()
    };

    await executeSelfHostedWaJob(
      {
        id: "job-missing",
        data: {
          action: "send",
          accountId: "acc-1",
          businessId: "biz-1",
          to: "+919876543210",
          type: "image",
          text: "Hello Acme Corp",
          mediaAssetId: "asset-missing",
          campaignId: "camp-1",
          campaignLeadId: "lead-2",
          idempotencyKey: "idem-missing-1"
        },
        moveToDelayed: vi.fn()
      } as unknown as Job<SelfHostedWaJobData>,
      { redis: createFakeRedis(), adapter: adapter as never }
    );

    expect(adapter.sendImage).not.toHaveBeenCalled();
    expect(adapter.sendText).not.toHaveBeenCalled();
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: "FAILED",
          error: "MEDIA_NOT_FOUND",
          messageType: "IMAGE"
        })
      })
    );
    expect(leadUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "lead-2" },
        data: expect.objectContaining({ status: "FAILED", error: "MEDIA_NOT_FOUND" })
      })
    );
  });

  it("still sends plain text for text templates with messageType=TEXT", async () => {
    const upsertSpy = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaignLead, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaign, "update").mockResolvedValue({} as never);

    const adapter = {
      sendImage: vi.fn(),
      sendText: vi.fn().mockResolvedValue({ success: true, providerMessageId: "msg-txt-1" })
    };

    await executeSelfHostedWaJob(
      {
        id: "job-txt",
        data: {
          action: "send",
          accountId: "acc-1",
          businessId: "biz-1",
          to: "+919876543210",
          type: "text",
          text: "Plain text message",
          campaignId: "camp-1",
          campaignLeadId: "lead-3",
          idempotencyKey: "idem-txt-1"
        },
        moveToDelayed: vi.fn()
      } as unknown as Job<SelfHostedWaJobData>,
      { redis: createFakeRedis(), adapter: adapter as never }
    );

    expect(adapter.sendText).toHaveBeenCalledWith("acc-1", "+919876543210", "Plain text message");
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ messageType: "TEXT", status: "SENT" })
      })
    );
  });
});
