import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import {
  HuggingFaceProvider,
  type OpenAIClientLike
} from "../services/llm/huggingface.provider.js";
import { LLMService } from "../services/llm/llm.service.js";
import { LLMProviderError } from "../services/llm/llm.types.js";
import type { HuggingFaceConfig } from "../services/llm/llm.config.js";

const BASE_CONFIG: HuggingFaceConfig = {
  enabled: true,
  token: "hf_test_token_123",
  model: "Qwen/Qwen2.5-7B-Instruct",
  baseUrl: "https://router.huggingface.co/v1",
  maxTokens: 800,
  timeoutMs: 5000
};

function makeMockProvider(
  createImpl: OpenAIClientLike["chat"]["completions"]["create"],
  cfgOverride?: Partial<HuggingFaceConfig>
) {
  return new HuggingFaceProvider({
    configProvider: () => ({ ...BASE_CONFIG, ...cfgOverride }),
    clientFactory: () => ({
      chat: { completions: { create: createImpl } }
    }),
    retryBaseDelayMs: 5
  });
}

describe("HuggingFaceProvider & LLMService (12 required scenarios)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.aIGenerationLog, "create").mockResolvedValue({} as never);
  });

  it("1. handles Hugging Face authentication failure (401) without retrying", async () => {
    const createMock = vi.fn().mockRejectedValue({ status: 401, message: "Invalid token" });
    const provider = makeMockProvider(createMock);

    await expect(
      provider.completeChat({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "AUTH_FAILED", statusCode: 401 });
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("2. handles unavailable/unsupported model (404) cleanly", async () => {
    const createMock = vi.fn().mockRejectedValue({ status: 404, message: "Model not found" });
    const provider = makeMockProvider(createMock);

    await expect(
      provider.completeChat({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE", statusCode: 400 });
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("3. completes successful lead analysis generation with token usage", async () => {
    const createMock = vi.fn().mockResolvedValue({
      model: "Qwen/Qwen2.5-7B-Instruct",
      choices: [
        {
          message: {
            content: JSON.stringify({
              business_summary: "Sri Sai Clinic is a local healthcare clinic in Hosur.",
              potential_website_requirement: "HIGH",
              possible_digital_services: ["Website Design", "Local SEO"],
              lead_quality_explanation: "No dedicated website and listed in Hosur.",
              suggested_approach: "Share a healthcare demo website.",
              confidence_score: 0.88,
              known_facts: ["Category: Healthcare & Clinic", "Location: Hosur"],
              assumptions: ["May benefit from online appointment booking"]
            })
          }
        }
      ],
      usage: { prompt_tokens: 120, completion_tokens: 90, total_tokens: 210 }
    });

    const service = new LLMService(makeMockProvider(createMock));
    const res = await service.analyzeLead({
      businessName: "Sri Sai Clinic",
      category: "Healthcare & Clinic",
      location: "Hosur, Tamil Nadu",
      hasWebsite: false,
      hasPhone: true,
      hasEmail: false
    });

    expect(res.analysis.potential_website_requirement).toBe("HIGH");
    expect(res.analysis.possible_digital_services).toContain("Website Design");
    expect(prisma.aIGenerationLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SUCCESS", totalTokens: 210 })
      })
    );
  });

  it("4. generates Tamil outreach message with human approval required", async () => {
    const createMock = vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              language: "Tamil",
              channel: "whatsapp",
              subject: null,
              message: "வணக்கம் Sri Sai Clinic, உங்கள் மருத்துவமனைக்கு இணையதளம் அமைக்க உதவலாம்.",
              personalization_reasons: ["No website detected"],
              used_business_facts: ["Sri Sai Clinic", "Hosur"],
              requires_human_approval: true
            })
          }
        }
      ]
    });

    const service = new LLMService(makeMockProvider(createMock));
    const res = await service.generateOutreach({
      businessName: "Sri Sai Clinic",
      category: "Healthcare & Clinic",
      location: "Hosur",
      hasWebsite: false,
      language: "Tamil",
      tone: "friendly",
      channel: "whatsapp"
    });

    expect(res.outreach.language).toBe("Tamil");
    expect(res.outreach.requires_human_approval).toBe(true);
  });

  it("5. generates English email outreach message", async () => {
    const createMock = vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              language: "English",
              channel: "email",
              subject: "Website concept for Hosur Dental Care",
              message: "Hello Hosur Dental Care team, we help local clinics build fast websites.",
              personalization_reasons: ["No website found"],
              used_business_facts: ["Hosur Dental Care"],
              requires_human_approval: true
            })
          }
        }
      ]
    });

    const service = new LLMService(makeMockProvider(createMock));
    const res = await service.generateOutreach({
      businessName: "Hosur Dental Care",
      category: "Dental Clinic",
      location: "Hosur",
      hasWebsite: false,
      language: "English",
      tone: "professional",
      channel: "email"
    });

    expect(res.outreach.language).toBe("English");
    expect(res.outreach.channel).toBe("email");
    expect(res.outreach.subject).toBeTruthy();
  });

  it("6. rejects invalid non-JSON model responses", async () => {
    const createMock = vi.fn().mockResolvedValue({
      choices: [{ message: { content: "Here is some plain text without JSON." } }]
    });

    const service = new LLMService(makeMockProvider(createMock));
    await expect(
      service.analyzeLead({
        businessName: "Test Shop",
        category: "Retail",
        location: "Hosur",
        hasWebsite: false,
        hasPhone: false,
        hasEmail: false
      })
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("7. handles API timeouts cleanly", async () => {
    const createMock = vi.fn().mockRejectedValue({ name: "AbortError", message: "The operation was aborted" });
    const provider = makeMockProvider(createMock);

    await expect(
      provider.completeChat({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "TIMEOUT", statusCode: 504 });
    expect(createMock).toHaveBeenCalledTimes(3);
  });

  it("8. retries on rate limiting (429) with backoff and succeeds", async () => {
    const createMock = vi
      .fn()
      .mockRejectedValueOnce({ status: 429, message: "Rate limit" })
      .mockResolvedValueOnce({
        choices: [{ message: { content: "{\"ok\":true}" } }]
      });

    const provider = makeMockProvider(createMock);
    const res = await provider.completeChat({ messages: [{ role: "user", content: "hi" }] });
    expect(res.content).toBe("{\"ok\":true}");
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  it("9. fails cleanly when HF_TOKEN is missing", async () => {
    const createMock = vi.fn();
    const provider = makeMockProvider(createMock, { token: "" });

    await expect(
      provider.completeChat({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toThrowError(LLMProviderError);
    await expect(
      provider.completeChat({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "MISSING_TOKEN", statusCode: 503 });
    expect(createMock).not.toHaveBeenCalled();
  });

  it("10. rejects invalid structured JSON output failing Zod validation", async () => {
    const createMock = vi.fn().mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({ business_summary: "short" }) } }]
    });

    const service = new LLMService(makeMockProvider(createMock));
    await expect(
      service.analyzeLead({
        businessName: "Test Shop",
        category: "Retail",
        location: "Hosur",
        hasWebsite: false,
        hasPhone: false,
        hasEmail: false
      })
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("11. recommends only real MediaAsset DB records and drops invented IDs", async () => {
    vi.spyOn(prisma.mediaAsset, "findMany").mockResolvedValue([
      {
        id: "asset-real-1",
        title: "Clinic Starter Website Demo",
        type: "DEMO_WEBSITE",
        url: "https://demos.yazhven.in/clinic",
        description: "Modern clinic website demo",
        categoryId: "cat-1",
        tags: ["clinic", "healthcare"],
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        category: { name: "Healthcare & Clinic" }
      } as never
    ]);

    const createMock = vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              recommended_asset_ids: ["asset-real-1", "invented-fake-id"],
              reasoning: [
                { asset_id: "asset-real-1", reason: "Matches clinic category" },
                { asset_id: "invented-fake-id", reason: "Hallucinated" }
              ]
            })
          }
        }
      ]
    });

    const service = new LLMService(makeMockProvider(createMock));
    const res = await service.recommendDemos({
      businessName: "Sri Sai Clinic",
      category: "Healthcare & Clinic",
      location: "Hosur",
      hasWebsite: false
    });

    expect(res.recommendations).toHaveLength(1);
    expect(res.recommendations[0].id).toBe("asset-real-1");
    expect(res.recommendations[0].url).toBe("https://demos.yazhven.in/clinic");
  });

  it("12. enforces human approval and blocks follow-ups on replied or suppressed leads", async () => {
    vi.spyOn(prisma.campaignLead, "findFirst").mockResolvedValue({ id: "lead-replied" } as never);
    const service = new LLMService(makeMockProvider(vi.fn()));

    await expect(
      service.generateFollowup({
        businessId: "biz-1",
        businessName: "Sri Sai Clinic",
        category: "Healthcare & Clinic",
        location: "Hosur",
        previousMessage: "Initial hello",
        campaignStatus: "SENT",
        followupNumber: 1,
        language: "English",
        channel: "whatsapp"
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "FOLLOWUP_BLOCKED_REPLIED" });
  });
});
