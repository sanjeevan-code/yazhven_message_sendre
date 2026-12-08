import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { env } from "../config/env.js";
import { selfHostedWaQueue } from "../lib/queue.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("Category-Based WhatsApp Messaging", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. returns database category IDs from GET /api/v1/categories", async () => {
    vi.spyOn(prisma.business, "groupBy")
      .mockResolvedValueOnce([
        { category: "Hospital", _count: { id: 69 }, _avg: { leadScore: 65 } } as never
      ])
      .mockResolvedValueOnce([
        { category: "Hospital", _count: { id: 60 } } as never
      ]);

    vi.spyOn(prisma.businessCategory, "findMany").mockResolvedValue([
      { id: "cat-hosp-1", name: "Hospital", slug: "hospital" } as never
    ]);
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", category: "Hospital", categoryId: "cat-hosp-1", phone: "+919876543210" } as never
    ]);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([]);

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/categories" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.categories[0]).toMatchObject({
      id: "cat-hosp-1",
      name: "Hospital",
      totalBusinesses: 69,
      withoutWebsite: 60,
      averageLeadScore: 65
    });
    await app.close();
  });

  it("2. filters eligible recipients by categoryId, minLeadScore, websiteStatus, opt-in, and suppression", async () => {
    vi.spyOn(prisma.businessCategory, "findUnique").mockResolvedValue({
      id: "cat-hosp-1",
      name: "Hospital",
      slug: "hospital"
    } as never);

    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "b1",
        name: "Eligible Hospital",
        category: "Hospital",
        city: "Hosur",
        state: "Tamil Nadu",
        phone: "+919876543210",
        website: null,
        hasWebsite: false,
        leadScore: 80,
        whatsappOptIn: true
      },
      {
        id: "b2",
        name: "No Consent Hospital",
        category: "Hospital",
        city: "Hosur",
        state: "Tamil Nadu",
        phone: "+919876543211",
        website: null,
        hasWebsite: false,
        leadScore: 75,
        whatsappOptIn: false
      },
      {
        id: "b3",
        name: "Suppressed Hospital",
        category: "Hospital",
        city: "Hosur",
        state: "Tamil Nadu",
        phone: "+919876543212",
        website: null,
        hasWebsite: false,
        leadScore: 75,
        whatsappOptIn: true
      }
    ] as never);

    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543212" } as never
    ]);

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      headers: createTestAuthHeader("ADMIN"),
      url: "/api/v1/self-hosted-whatsapp/eligible-recipients",
      payload: {
        categoryId: "cat-hosp-1",
        minLeadScore: 60,
        websiteStatus: "no_website"
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.totalInFilter).toBe(3);
    expect(body.eligibleCount).toBe(1);
    expect(body.recipients[0].eligible).toBe(true);
    expect(body.recipients[1].ineligibleReason).toContain("opt-in");
    expect(body.recipients[2].ineligibleReason).toContain("suppression");
    await app.close();
  });

  it("3. returns 404 for unknown categoryId and blocks disconnected account on send-category", async () => {
    vi.spyOn(prisma.businessCategory, "findUnique").mockResolvedValue(null);
    const app = await buildApp();

    const missingCat = await app.inject({
      method: "POST",
      headers: createTestAuthHeader("ADMIN"),
      url: "/api/v1/self-hosted-whatsapp/eligible-recipients",
      payload: { categoryId: "does-not-exist" }
    });
    expect(missingCat.statusCode).toBe(404);

    const prevFlag = env.EXPERIMENTAL_WA_ENABLED;
    env.EXPERIMENTAL_WA_ENABLED = true;
    try {
      vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
        id: "acct-1",
        status: "DISCONNECTED"
      } as never);

      const disconnectedRes = await app.inject({
        method: "POST",
      headers: createTestAuthHeader("ADMIN"),
        url: "/api/v1/self-hosted-whatsapp/send-category",
        payload: {
          accountId: "acct-1",
          categoryId: "cat-hosp-1",
          text: "Hello {{name}}",
          confirmed: true
        }
      });
      expect(disconnectedRes.statusCode).toBe(400);
    } finally {
      env.EXPERIMENTAL_WA_ENABLED = prevFlag;
    }

    await app.close();
  });

  it("4. applies all websiteStatus filters and combined common settings on eligible-recipients and send-category", async () => {
    vi.spyOn(prisma.businessCategory, "findUnique").mockResolvedValue({
      id: "cat-rest-1",
      name: "Restaurant & Dining"
    } as never);
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "biz-1",
        name: "Spice Garden",
        category: "Restaurant & Dining",
        city: "Austin",
        phone: "+919876543210",
        leadScore: 72,
        hasWebsite: true,
        website: "https://spicegarden.example",
        buyingSignals: { outdatedDesign: true },
        whatsappOptIn: true
      },
      {
        id: "biz-2",
        name: "No Site Bistro",
        category: "Restaurant & Dining",
        city: "Austin",
        phone: "+919876543219",
        leadScore: 75,
        hasWebsite: false,
        website: null,
        buyingSignals: null,
        whatsappOptIn: true
      }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([]);

    const app = await buildApp();

    const statuses = [
      { input: "no_website", expectedEligible: 1 },
      { input: "has_website", expectedEligible: 1 },
      { input: "needs_improvement", expectedEligible: 1 },
      { input: "unknown", expectedEligible: 1 }
    ] as const;

    for (const { input, expectedEligible } of statuses) {
      const res = await app.inject({
        method: "POST",
      headers: createTestAuthHeader("ADMIN"),
        url: "/api/v1/self-hosted-whatsapp/eligible-recipients",
        payload: {
          categoryId: "cat-rest-1",
          minLeadScore: 60,
          websiteStatus: input
        }
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.eligibleCount).toBe(expectedEligible);
    }

    const prevFlag = env.EXPERIMENTAL_WA_ENABLED;
    env.EXPERIMENTAL_WA_ENABLED = true;
    try {
      vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
        id: "acct-conn-1",
        status: "CONNECTED"
      } as never);
      vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
      vi.spyOn(prisma, "$transaction").mockImplementation((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          campaign: { create: vi.fn().mockResolvedValue({ id: "camp-cat-1" }) },
          campaignLead: { create: vi.fn().mockResolvedValue({ id: "lead-cat-1" }) }
        })) as never);
      const queueSpy = vi.spyOn(selfHostedWaQueue, "add").mockResolvedValue({ id: "job-1" } as never);

      const sendRes = await app.inject({
        method: "POST",
        headers: createTestAuthHeader("ADMIN"),
        url: "/api/v1/self-hosted-whatsapp/send-category",
        payload: {
          accountId: "acct-conn-1",
          categoryId: "cat-rest-1",
          templateId: "tpl-1",
          text: "Hello {{name}} from {{city}}",
          minLeadScore: 60,
          websiteStatus: "needs_improvement",
          confirmed: true
        }
      });

      expect(sendRes.statusCode).toBe(202);
      const sendBody = JSON.parse(sendRes.body);
      expect(sendBody.queuedCount).toBe(1);
      expect(sendBody.campaignId).toBe("camp-cat-1");
      expect(sendBody.categoryName).toBe("Restaurant & Dining");
      expect(queueSpy).toHaveBeenCalledTimes(1);
    } finally {
      env.EXPERIMENTAL_WA_ENABLED = prevFlag;
    }

    await app.close();
  });

  it("5. returns filtered eligibleRecipients per category on GET /api/v1/categories without altering total counts", async () => {
    vi.spyOn(prisma.business, "groupBy")
      .mockResolvedValueOnce([
        { category: "Hospital", _count: { id: 69 }, _avg: { leadScore: 65 } } as never
      ])
      .mockResolvedValueOnce([
        { category: "Hospital", _count: { id: 60 } } as never
      ]);

    vi.spyOn(prisma.businessCategory, "findMany").mockResolvedValue([
      { id: "cat-hosp-1", name: "Hospital", slug: "hospital" } as never
    ]);

    const findManySpy = vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", category: "Hospital", categoryId: "cat-hosp-1", phone: "+919876543210" } as never,
      { id: "b2", category: "Hospital", categoryId: "cat-hosp-1", phone: "+919876543211" } as never
    ]);

    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543211" } as never
    ]);

    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/categories?minLeadScore=60&websiteStatus=no_website"
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.categories[0]).toMatchObject({
      id: "cat-hosp-1",
      name: "Hospital",
      totalBusinesses: 69,
      withoutWebsite: 60,
      averageLeadScore: 65,
      eligibleRecipients: 1
    });
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          leadScore: { gte: 60 },
          hasWebsite: false,
          whatsappOptIn: true
        })
      })
    );
    await app.close();
  });

  it("6. computes full eligibility breakdown across all 6 exclusion scenarios", async () => {
    vi.spyOn(prisma.businessCategory, "findUnique").mockResolvedValue({
      id: "cat-hosp-1",
      name: "Hospital"
    } as never);

    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      {
        id: "b-eligible",
        name: "Eligible Care Hospital",
        category: "Hospital",
        phone: "+919876543210",
        leadScore: 80,
        hasWebsite: false,
        website: null,
        whatsappOptIn: true
      },
      {
        id: "b-no-optin",
        name: "No OptIn Hospital",
        category: "Hospital",
        phone: "+919876543211",
        leadScore: 75,
        hasWebsite: false,
        website: null,
        whatsappOptIn: false
      },
      {
        id: "b-suppressed",
        name: "Suppressed Hospital",
        category: "Hospital",
        phone: "+91 98765-43212",
        leadScore: 85,
        hasWebsite: false,
        website: null,
        whatsappOptIn: true
      },
      {
        id: "b-bad-phone",
        name: "Invalid Phone Hospital",
        category: "Hospital",
        phone: "N/A",
        leadScore: 70,
        hasWebsite: false,
        website: null,
        whatsappOptIn: false
      },
      {
        id: "b-low-score",
        name: "Low Score Hospital",
        category: "Hospital",
        phone: "+919876543213",
        leadScore: 40,
        hasWebsite: false,
        website: null,
        whatsappOptIn: true
      },
      {
        id: "b-website-mismatch",
        name: "Has Website Hospital",
        category: "Hospital",
        phone: "+919876543214",
        leadScore: 90,
        hasWebsite: true,
        website: "https://hospital.example",
        whatsappOptIn: true
      }
    ] as never);

    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543212" } as never
    ]);

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      headers: createTestAuthHeader("ADMIN"),
      url: "/api/v1/self-hosted-whatsapp/eligible-recipients",
      payload: {
        categoryId: "cat-hosp-1",
        minLeadScore: 60,
        websiteStatus: "no_website"
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.eligibleCount).toBe(1);
    expect(body.breakdown).toEqual({
      totalInCategory: 6,
      withValidPhone: 5,
      withOptIn: 4,
      withoutOptIn: 2,
      suppressed: 1,
      excludedByScore: 1,
      excludedByWebsiteStatus: 1,
      eligibleCount: 1
    });

    const reasons = new Map<string, string | null>(
      body.recipients.map((r: { id: string; ineligibleReason: string | null }) => [
        r.id,
        r.ineligibleReason
      ])
    );
    expect(reasons.get("b-eligible")).toBeNull();
    expect(reasons.get("b-no-optin")).toContain("opt-in");
    expect(reasons.get("b-suppressed")).toContain("suppression");
    expect(reasons.get("b-bad-phone")).toContain("phone");
    expect(reasons.get("b-low-score")).toContain("below minimum");
    expect(reasons.get("b-website-mismatch")).toContain("website status");
    await app.close();
  });

  it("7. records explicit WhatsApp opt-in with consentSource and blocks suppressed recipients", async () => {
    vi.spyOn(prisma.business, "findUnique").mockResolvedValueOnce({
      id: "b-sup",
      phone: "+919876543212",
      whatsappOptIn: false
    } as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValueOnce([
      { value: "+919876543212" } as never
    ]);

    const app = await buildApp();
    const blockedRes = await app.inject({
      method: "POST",
      headers: createTestAuthHeader("ADMIN"),
      url: "/api/v1/businesses/b-sup/whatsapp-opt-in",
      payload: { optedIn: true, consentSource: "Inbound WhatsApp inquiry" }
    });
    expect(blockedRes.statusCode).toBe(400);

    vi.spyOn(prisma.business, "findUnique").mockResolvedValueOnce({
      id: "b-ok",
      phone: "+919876543210",
      whatsappOptIn: false
    } as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValueOnce([]);
    const updateSpy = vi.spyOn(prisma.business, "update").mockResolvedValue({
      id: "b-ok",
      whatsappOptIn: true
    } as never);
    const crmSpy = vi.spyOn(prisma.cRMActivity, "create").mockResolvedValue({ id: "act-1" } as never);

    const okRes = await app.inject({
      method: "POST",
      headers: createTestAuthHeader("ADMIN"),
      url: "/api/v1/businesses/b-ok/whatsapp-opt-in",
      payload: { optedIn: true, consentSource: "Website contact form" }
    });
    expect(okRes.statusCode).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith({
      where: { id: "b-ok" },
      data: expect.objectContaining({
        whatsappOptIn: true,
        consentSource: "Website contact form",
        consentMethod: "MANUAL"
      })
    });
    expect(crmSpy).toHaveBeenCalledTimes(1);
    await app.close();
  });
});

