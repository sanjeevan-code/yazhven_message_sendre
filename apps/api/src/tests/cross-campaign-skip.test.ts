import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { signAuthToken } from "../services/auth.service.js";

describe("Cross-campaign 30-day duplicate protection", () => {
  const token = signAuthToken({
    id: "admin-1",
    email: "admin@leadflow.local",
    name: "Admin",
    role: "ADMIN"
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("marks recently contacted phones as ALREADY_CONTACTED in preview-targets", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "biz-1",
        name: "Contacted Biz",
        category: "Cafe",
        phone: "+919876543210",
        whatsappOptIn: true,
        leadScore: 80
      },
      {
        id: "biz-2",
        name: "Fresh Biz",
        category: "Cafe",
        phone: "+919876543211",
        whatsappOptIn: true,
        leadScore: 80
      }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.message, "findMany").mockResolvedValue([
      { recipientAddress: "+919876543210" }
    ] as never);

    const app = await buildApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/campaigns/preview-targets",
        headers: { authorization: `Bearer ${token}` },
        payload: { mode: "all" }
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.eligibleCount).toBe(1);
      expect(body.breakdown.alreadyContacted).toBe(1);
      expect(body.items[0].ineligibleReason).toBe("ALREADY_CONTACTED");
      expect(body.items[1].eligible).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("blocks creating a duplicate SENDING/PAUSED campaign for same name + template", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "biz-2",
        name: "Fresh Biz",
        category: "Cafe",
        phone: "+919876543211",
        whatsappOptIn: true
      }
    ] as never);
    vi.spyOn(prisma.messageTemplate, "findUnique").mockResolvedValue({
      id: "tpl-1",
      mediaAsset: null
    } as never);
    vi.spyOn(prisma.campaign, "findFirst").mockResolvedValue({
      id: "camp-existing",
      name: "Cafe - proper template",
      status: "PAUSED"
    } as never);

    const app = await buildApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/campaigns",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          name: "Cafe - proper template",
          channel: "WHATSAPP",
          templateId: "tpl-1",
          templateBody: "Hello {{business_name}}",
          businessIds: ["biz-2"],
          consentConfirmed: true
        }
      });
      expect(res.statusCode).toBe(409);
      expect(JSON.stringify(res.json())).toContain("already PAUSED");
    } finally {
      await app.close();
    }
  });
});
