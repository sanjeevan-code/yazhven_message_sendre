import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { createActiveLLMProvider } from "../services/llm/provider.factory.js";
import { LocalLLMProvider } from "../services/llm/local.provider.js";
import { LLMService } from "../services/llm/llm.service.js";
import { analyzeHtmlDeterministically } from "../services/intelligence/website-intelligence.service.js";
import { detectBuyingSignals } from "../services/intelligence/buying-signals.service.js";
import { extractDecisionMakersFromPublicText } from "../services/intelligence/decision-maker.service.js";
import { classifyPublicEmail } from "../services/intelligence/email-intelligence.service.js";
import { classifyAndDraftReply } from "../services/intelligence/reply-intelligence.service.js";

describe("LocalLLMProvider & Sellbird-Inspired Intelligence", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.aIGenerationLog, "create").mockResolvedValue({} as never);
  });

  it("selects local provider explicitly via createActiveLLMProvider('local')", () => {
    const provider = createActiveLLMProvider("local");
    expect(provider.name).toBe("local");
  });

  it("detects runtime offline gracefully without falling back to paid providers", async () => {
    const provider = new LocalLLMProvider({
      configProvider: () => ({
        enabled: true,
        baseUrl: "http://localhost:11434/v1",
        model: "qwen2.5:3b",
        contextLength: 2048,
        maxConcurrent: 1,
        maxTokens: 800,
        timeoutMs: 5000
      }),
      fetchImpl: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) as unknown as typeof fetch
    });

    const diag = await provider.detectRuntimeHealth();
    expect(diag.runtimeReachable).toBe(false);
    expect(diag.cpuCores).toBeGreaterThan(0);
    expect(diag.totalMemoryMb).toBeGreaterThan(0);

    await expect(
      provider.generateText({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR", statusCode: 503 });
  });

  it("generates structured Tamil & English outreach using LocalLLMProvider and caches repeat calls", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        model: "qwen2.5:3b",
        choices: [
          {
            message: {
              content: JSON.stringify({
                language: "Tamil",
                channel: "whatsapp",
                subject: null,
                message: "வணக்கம், உங்கள் வணிகத்திற்கு இணையதளம் உருவாக்க உதவலாம்.",
                personalization_reasons: ["No website"],
                used_business_facts: ["Hosur"],
                requires_human_approval: true
              })
            }
          }
        ],
        usage: { prompt_tokens: 50, completion_tokens: 40, total_tokens: 90 }
      })
    });

    const provider = new LocalLLMProvider({
      configProvider: () => ({
        enabled: true,
        baseUrl: "http://localhost:11434/v1",
        model: "qwen2.5:3b",
        contextLength: 2048,
        maxConcurrent: 1,
        maxTokens: 800,
        timeoutMs: 5000
      }),
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    const service = new LLMService(provider);
    const first = await service.generateOutreach({
      businessName: "Hosur Auto Care",
      category: "Automotive & Repair",
      location: "Hosur, Tamil Nadu",
      hasWebsite: false,
      language: "Tamil",
      tone: "friendly",
      channel: "whatsapp"
    });
    const second = await service.generateOutreach({
      businessName: "Hosur Auto Care",
      category: "Automotive & Repair",
      location: "Hosur, Tamil Nadu",
      hasWebsite: false,
      language: "Tamil",
      tone: "friendly",
      channel: "whatsapp"
    });

    expect(first.outreach.language).toBe("Tamil");
    expect(first.outreach.requires_human_approval).toBe(true);
    expect(second.outreach.message).toBe(first.outreach.message);
    expect(fetchMock).toHaveBeenCalledTimes(1); // Cached on repeat!
  });

  it("analyzes HTML deterministically for SEO gaps, tech stack, and buying signals", () => {
    const html = `
      <html>
        <head><title>Test Garage</title></head>
        <body>
          <script src="/wp-content/themes/demo/app.js"></script>
          <p>© 2021 Test Garage</p>
        </body>
      </html>
    `;
    const intel = analyzeHtmlDeterministically("https://testgarage.in", html);
    expect(intel.technologies).toContain("WordPress");
    expect(intel.hasSchemaMarkup).toBe(false);
    expect(intel.hasOnlineBooking).toBe(false);
    expect(intel.seoGaps).toContain("Missing meta description");
    expect(intel.signals.map((s) => s.type)).toEqual(
      expect.arrayContaining(["NO_ONLINE_BOOKING", "NO_SCHEMA_MARKUP", "STALE_BLOG", "TECH_STACK"])
    );

    const noSiteSignals = detectBuyingSignals({ hasWebsite: false });
    expect(noSiteSignals[0].type).toBe("NO_WEBSITE");
  });

  it("extracts decision makers only with evidence and classifies emails conservatively", () => {
    const people = extractDecisionMakersFromPublicText(
      "About Us: Ramesh Kumar - Founder and Priya Nair - Manager.",
      "https://example.in/about"
    );
    expect(people).toHaveLength(2);
    expect(people[0]).toMatchObject({
      name: "Ramesh Kumar",
      role: "Founder",
      sourceUrl: "https://example.in/about"
    });

    expect(classifyPublicEmail("info@example.in").status).toBe("RISKY");
    expect(classifyPublicEmail("ramesh@example.in", { guessed: true }).status).toBe("GUESSED");
    expect(classifyPublicEmail("ramesh@example.in", { externallyVerified: true }).status).toBe("VERIFIED");
    expect(classifyPublicEmail("bad-email").status).toBe("INVALID");
  });

  it("detects OPT_OUT and INTERESTED replies deterministically for human review", async () => {
    const optOut = await classifyAndDraftReply({
      businessName: "Hosur Auto Care",
      replyText: "Please STOP messaging us and unsubscribe."
    });
    expect(optOut.intent).toBe("OPT_OUT");
    expect(optOut.shouldSuppress).toBe(true);
    expect(optOut.shouldStopAutomation).toBe(true);
    expect(optOut.draftReply).toBeNull();

    const interested = await classifyAndDraftReply({
      businessName: "Hosur Auto Care",
      replyText: "Yes interested, please share demo and price."
    });
    expect(interested.intent).toBe("INTERESTED");
    expect(interested.requiresHumanApproval).toBe(true);
    expect(interested.draftReply).toBeTruthy();
  });
});
