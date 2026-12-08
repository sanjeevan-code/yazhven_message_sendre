import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { LLMService } from "../services/llm/llm.service.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("P5 – Hybrid AI Opportunity Qualification", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. requires auth and qualifies opportunity using Hybrid AI without modifying consent", async () => {
    const app = await buildApp();
    const unauth = await app.inject({
      method: "POST",
      url: "/api/v1/ai/qualify-opportunity",
      payload: { businessId: "biz-1" }
    });
    expect(unauth.statusCode).toBe(401);

    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({
      id: "biz-1",
      name: "Care Hospital",
      category: "Hospital",
      city: "Hosur",
      state: "TN",
      country: "India",
      hasWebsite: false,
      website: null,
      phone: "+919876543210",
      email: "care@hospital.in",
      leadScore: 80,
      whatsappOptIn: true,
      websiteDetails: null,
      buyingSignals: null
    } as never);

    vi.spyOn(LLMService.prototype, "analyzeLead").mockResolvedValue({
      provider: "local",
      model: "qwen2.5:7b-instruct",
      analysis: {
        business_summary: "Established hospital without a website.",
        potential_website_requirement: "High",
        possible_digital_services: ["Website", "Appointment Booking"],
        lead_quality_explanation: "Strong local presence with no web presence.",
        suggested_approach: "Offer a mobile-first hospital website demo.",
        confidence_score: 0.9,
        known_facts: ["No website"],
        assumptions: []
      }
    } as never);

    const updateSpy = vi.spyOn(prisma.business, "update").mockResolvedValue({} as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/ai/qualify-opportunity",
      headers: createTestAuthHeader("USER"),
      payload: { businessId: "biz-1" }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.qualification.buyingIntentScore).toBeGreaterThanOrEqual(80);
    expect(body.qualification.priorityTier).toBe("HIGH");
    expect(body.qualification.suggestedChannel).toBe("WHATSAPP");
    expect(body.qualification.provider).toBe("local");
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ whatsappOptIn: true })
      })
    );
    await app.close();
  });
});
