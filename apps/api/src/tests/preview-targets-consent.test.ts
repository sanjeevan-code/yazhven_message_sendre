import { describe, it, expect, beforeEach, vi } from "vitest";
import Fastify from "fastify";
import { campaignsRoutes } from "../routes/campaigns.routes.js";
import { prisma } from "@leadflow/database";
import { errorHandler } from "../lib/error-handler.js";

vi.mock("../services/auth.service.js", () => ({
  requireAuth: async (req: { authUser?: { id: string; role: string } }) => {
    req.authUser = { id: "user-123", role: "ADMIN" };
  }
}));

describe("preview-targets and bulk consent", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.message, "findMany").mockResolvedValue([] as never);
  });

  it("counts businesses with valid phone and not suppressed even when whatsappOptIn is false, and returns breakdown", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", phone: "+919843296007", whatsappOptIn: false },
      { id: "b2", phone: null, whatsappOptIn: false },
      { id: "b3", phone: "+919843296008", whatsappOptIn: false }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919843296008" }
    ] as never);

    const app = Fastify();
    app.setErrorHandler(errorHandler);
    await app.register(campaignsRoutes);

    const res = await app.inject({
      method: "POST",
      url: "/campaigns/preview-targets",
      payload: { mode: "categories", categories: ["Cafe & Bakery"] }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.eligibleCount).toBe(1);
    expect(body.breakdown).toEqual({
      totalFound: 3,
      noPhone: 1,
      landline: 0,
      suppressed: 1,
      alreadyContacted: 0,
      optedOut: 0,
      filteredByScoreOrWebsite: 0
    });
  });

  it("rejects POST /campaigns when consentConfirmed is not true", async () => {
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    await app.register(campaignsRoutes);

    const res = await app.inject({
      method: "POST",
      url: "/campaigns",
      payload: {
        name: "Test Campaign",
        templateBody: "Hello {{business_name}}",
        businessIds: ["b1"],
        consentConfirmed: false
      }
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toContain("CONSENT_REQUIRED");
  });

  it("records bulk_confirm consent with user id when consentConfirmed is true", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", phone: "+919843296007" }
    ] as never);
    const updateManySpy = vi.spyOn(prisma.business, "updateMany").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.campaign, "create").mockResolvedValue({ id: "camp-1" } as never);
    vi.spyOn(prisma.campaignLead, "create").mockResolvedValue({ id: "lead-1" } as never);

    const app = Fastify();
    app.setErrorHandler(errorHandler);
    await app.register(campaignsRoutes);

    const res = await app.inject({
      method: "POST",
      url: "/campaigns",
      payload: {
        name: "Test Campaign",
        templateBody: "Hello {{business_name}}",
        businessIds: ["b1"],
        consentConfirmed: true
      }
    });

    expect(res.statusCode).toBe(201);
    expect(updateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["b1"] } },
        data: expect.objectContaining({
          whatsappOptIn: true,
          consentSource: "bulk_confirm:user-123"
        })
      })
    );
  });
});
