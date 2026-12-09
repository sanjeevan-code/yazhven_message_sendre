import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "bullmq";
import { prisma } from "@leadflow/database";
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

describe("Direct send safety checks in executeSelfHostedWaJob", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({ whatsappOptIn: true } as never);
    vi.spyOn(prisma.suppression, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acc-1",
      status: "CONNECTED"
    } as never);
  });

  it("blocks direct send to a recently contacted number without creating a Message", async () => {
    vi.spyOn(prisma.message, "findFirst").mockResolvedValue({ id: "msg-prev" } as never);
    const upsertSpy = vi.spyOn(prisma.message, "upsert");
    const adapter = { sendText: vi.fn() };

    await expect(
      executeSelfHostedWaJob(
        {
          id: "direct-1",
          data: {
            action: "send",
            accountId: "acc-1",
            businessId: "biz-1",
            to: "+919876543210",
            type: "text",
            text: "Hello",
            idempotencyKey: "idem-direct-1"
          },
          moveToDelayed: vi.fn()
        } as unknown as Job<SelfHostedWaJobData>,
        { redis: createFakeRedis(), adapter: adapter as never }
      )
    ).rejects.toThrow("ALREADY_CONTACTED");

    expect(adapter.sendText).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it("blocks direct send to a landline without creating a Message", async () => {
    vi.spyOn(prisma.message, "findFirst").mockResolvedValue(null);
    const upsertSpy = vi.spyOn(prisma.message, "upsert");
    const adapter = { sendText: vi.fn() };

    await expect(
      executeSelfHostedWaJob(
        {
          id: "direct-2",
          data: {
            action: "send",
            accountId: "acc-1",
            businessId: "biz-1",
            to: "+914344221100",
            type: "text",
            text: "Hello",
            idempotencyKey: "idem-direct-2"
          },
          moveToDelayed: vi.fn()
        } as unknown as Job<SelfHostedWaJobData>,
        { redis: createFakeRedis(), adapter: adapter as never }
      )
    ).rejects.toThrow("NOT_WHATSAPP_CAPABLE");

    expect(adapter.sendText).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it("allows a normal direct send to an eligible mobile number", async () => {
    vi.spyOn(prisma.message, "findFirst").mockResolvedValue(null);
    const upsertSpy = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    const adapter = {
      sendText: vi.fn().mockResolvedValue({ success: true, providerMessageId: "msg-ok-1" })
    };

    await executeSelfHostedWaJob(
      {
        id: "direct-3",
        data: {
          action: "send",
          accountId: "acc-1",
          businessId: "biz-1",
          to: "+919876543210",
          type: "text",
          text: "Hello",
          idempotencyKey: "idem-direct-3"
        },
        moveToDelayed: vi.fn()
      } as unknown as Job<SelfHostedWaJobData>,
      { redis: createFakeRedis(), adapter: adapter as never }
    );

    expect(adapter.sendText).toHaveBeenCalledWith("acc-1", "+919876543210", "Hello");
    expect(upsertSpy).toHaveBeenCalledTimes(1);
  });
});
