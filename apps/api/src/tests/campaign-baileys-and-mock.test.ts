import { describe, it, expect, beforeEach, vi } from "vitest";
import { validateEnv } from "../config/env.js";
import { executeSelfHostedWaJob } from "../services/messaging/whatsapp/self-hosted-processor.js";
import { prisma } from "@leadflow/database";

describe("campaign Baileys routing and mock mode guard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects WHATSAPP_MOCK_MODE=true in production", () => {
    const res = validateEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      ENCRYPTION_KEY: "prod-encryption-key-with-more-than-32-chars!!",
      AUTH_SECRET: "prod-auth-secret-with-more-than-32-characters!!",
      ADMIN_PASSWORD: "ProdAdminPassword!2026",
      USER_PASSWORD: "ProdUserPassword!2026",
      WHATSAPP_MOCK_MODE: "true"
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      const fields = res.error.flatten().fieldErrors;
      expect(fields.WHATSAPP_MOCK_MODE).toBeDefined();
    }
  });

  it("fails fast with FAILED when WhatsApp account is disconnected", async () => {
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.campaign, "findUnique").mockResolvedValue({ status: "RUNNING" } as never);
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({ id: "biz-1", whatsappOptIn: true } as never);
    vi.spyOn(prisma.suppression, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acc-1",
      status: "DISCONNECTED"
    } as never);
    const msgUpsert = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    const leadUpdate = vi.spyOn(prisma.campaignLead, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaign, "update").mockResolvedValue({} as never);

    const adapter = { sendText: vi.fn() };
    await executeSelfHostedWaJob(
      {
        id: "job-1",
        data: {
          action: "send",
          accountId: "acc-1",
          businessId: "biz-1",
          to: "+919843296007",
          type: "text",
          text: "Hello",
          campaignId: "camp-1",
          campaignLeadId: "lead-1",
          idempotencyKey: "idem-1"
        },
        moveToDelayed: vi.fn()
      } as never,
      { redis: { set: vi.fn(), del: vi.fn() } as never, adapter: adapter as never }
    );

    expect(adapter.sendText).not.toHaveBeenCalled();
    expect(msgUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "FAILED" })
      })
    );
    expect(leadUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "FAILED" })
      })
    );
  });

  it("sends through Baileys adapter when account is CONNECTED", async () => {
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.campaign, "findUnique").mockResolvedValue({ status: "RUNNING" } as never);
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({ id: "biz-1", whatsappOptIn: true } as never);
    vi.spyOn(prisma.suppression, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acc-1",
      status: "CONNECTED"
    } as never);
    const msgUpsert = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaignLead, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.campaign, "update").mockResolvedValue({} as never);

    const adapter = {
      sendText: vi.fn().mockResolvedValue({ success: true, providerMessageId: "3EB0REALWAID" })
    };

    await executeSelfHostedWaJob(
      {
        id: "job-2",
        data: {
          action: "send",
          accountId: "acc-1",
          businessId: "biz-1",
          to: "+919843296007",
          type: "text",
          text: "Hello",
          campaignId: "camp-1",
          campaignLeadId: "lead-1",
          idempotencyKey: "idem-2"
        },
        moveToDelayed: vi.fn()
      } as never,
      {
        redis: { set: vi.fn().mockResolvedValue("OK"), del: vi.fn().mockResolvedValue(1) } as never,
        adapter: adapter as never
      }
    );

    expect(adapter.sendText).toHaveBeenCalledWith("acc-1", "+919843296007", "Hello");
    expect(msgUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: "SENT",
          providerMessageId: "3EB0REALWAID"
        })
      })
    );
  });
});
