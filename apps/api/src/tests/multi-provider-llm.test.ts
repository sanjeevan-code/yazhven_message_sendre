import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { createActiveLLMProvider } from "../services/llm/provider.factory.js";
import { GeminiProvider } from "../services/llm/gemini.provider.js";
import { OpenAICompatibleProvider } from "../services/llm/openai.provider.js";
import { HuggingFaceProvider } from "../services/llm/huggingface.provider.js";
import { LLMService } from "../services/llm/llm.service.js";

describe("Multi-Provider LLM Architecture", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.aIGenerationLog, "create").mockResolvedValue({} as never);
  });

  it("selects huggingface, gemini, or openai provider explicitly", () => {
    expect(createActiveLLMProvider("huggingface").name).toBe("huggingface");
    expect(createActiveLLMProvider("gemini").name).toBe("gemini");
    expect(createActiveLLMProvider("openai").name).toBe("openai");
  });

  it("reports MISSING_TOKEN when Gemini or OpenAI credentials are absent", async () => {
    const gemini = new GeminiProvider({
      configProvider: () => ({ apiKey: "", model: "gemini-2.0-flash", maxTokens: 800, timeoutMs: 5000 })
    });
    const openai = new OpenAICompatibleProvider({
      configProvider: () => ({ apiKey: "", model: "gpt-4o-mini", maxTokens: 800, timeoutMs: 5000 })
    });

    await expect(
      gemini.generateText({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "MISSING_TOKEN", statusCode: 503 });

    await expect(
      openai.generateText({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "MISSING_TOKEN", statusCode: 503 });
  });

  it("handles invalid credentials (401/403) across Gemini and OpenAI without retrying", async () => {
    const geminiFetch = vi.fn().mockResolvedValue({ status: 403, ok: false });
    const gemini = new GeminiProvider({
      configProvider: () => ({ apiKey: "bad-key", model: "gemini-2.0-flash", maxTokens: 800, timeoutMs: 5000 }),
      fetchImpl: geminiFetch as unknown as typeof fetch,
      retryBaseDelayMs: 5
    });

    await expect(
      gemini.generateText({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "AUTH_FAILED", statusCode: 401 });
    expect(geminiFetch).toHaveBeenCalledTimes(1);

    const openaiCreate = vi.fn().mockRejectedValue({ status: 401, message: "Incorrect API key" });
    const openai = new OpenAICompatibleProvider({
      configProvider: () => ({ apiKey: "bad-key", model: "gpt-4o-mini", maxTokens: 800, timeoutMs: 5000 }),
      clientFactory: () => ({ chat: { completions: { create: openaiCreate } } }),
      retryBaseDelayMs: 5
    });

    await expect(
      openai.generateText({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "AUTH_FAILED", statusCode: 401 });
    expect(openaiCreate).toHaveBeenCalledTimes(1);
  });

  it("handles insufficient credits (HTTP 402) without silent provider fallback", async () => {
    const hfCreate = vi.fn().mockRejectedValue({ status: 402, message: "No credits" });
    const hf = new HuggingFaceProvider({
      configProvider: () => ({
        enabled: true,
        token: "hf_test",
        model: "meta-llama/Llama-3.1-8B-Instruct",
        baseUrl: "https://router.huggingface.co/v1",
        maxTokens: 800,
        timeoutMs: 5000
      }),
      clientFactory: () => ({ chat: { completions: { create: hfCreate } } }),
      retryBaseDelayMs: 5
    });

    const service = new LLMService(hf);
    await expect(
      service.analyzeLead({
        businessName: "Example Car Service Centre",
        category: "Automobile Service",
        location: "Hosur, Tamil Nadu",
        hasWebsite: false,
        hasPhone: true,
        hasEmail: false
      })
    ).rejects.toMatchObject({ code: "INSUFFICIENT_CREDITS", statusCode: 402 });
    expect(hfCreate).toHaveBeenCalledTimes(1);
    expect(hf.getUsage().failedRequests).toBe(1);
    expect(hf.getStatus().lastError).toContain("402");
  });

  it("handles timeouts and 429 rate-limit retries on Gemini", async () => {
    const timeoutFetch = vi.fn().mockRejectedValue({ name: "AbortError", message: "aborted" });
    const geminiTimeout = new GeminiProvider({
      configProvider: () => ({ apiKey: "g-key", model: "gemini-2.0-flash", maxTokens: 800, timeoutMs: 5000 }),
      fetchImpl: timeoutFetch as unknown as typeof fetch,
      retryBaseDelayMs: 5
    });

    await expect(
      geminiTimeout.generateText({ messages: [{ role: "user", content: "hi" }] })
    ).rejects.toMatchObject({ code: "TIMEOUT", statusCode: 504 });
    expect(timeoutFetch).toHaveBeenCalledTimes(3);

    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce({ status: 429, ok: false })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: "OK" }] } }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 }
        })
      });

    const geminiRetry = new GeminiProvider({
      configProvider: () => ({ apiKey: "g-key", model: "gemini-2.0-flash", maxTokens: 800, timeoutMs: 5000 }),
      fetchImpl: retryFetch as unknown as typeof fetch,
      retryBaseDelayMs: 5
    });

    const res = await geminiRetry.generateText({ messages: [{ role: "user", content: "hi" }] });
    expect(res.content).toBe("OK");
    expect(res.usage.totalTokens).toBe(7);
    expect(geminiRetry.getUsage().totalTokens).toBe(7);
    expect(geminiRetry.getStatus().lastSuccessAt).toBeTruthy();
  });

  it("generates Tamil and English outreach via common LLMService using Gemini and OpenAI providers", async () => {
    const geminiFetch = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    language: "Tamil",
                    channel: "whatsapp",
                    subject: null,
                    message: "வணக்கம் Example Car Service Centre, உங்கள் சேவை மையத்திற்கு இணையதளம் உருவாக்க உதவலாம்.",
                    personalization_reasons: ["No website detected"],
                    used_business_facts: ["Example Car Service Centre", "Hosur, Tamil Nadu"],
                    requires_human_approval: true
                  })
                }
              ]
            }
          }
        ],
        usageMetadata: { totalTokenCount: 95 }
      })
    });

    const geminiService = new LLMService(
      new GeminiProvider({
        configProvider: () => ({ apiKey: "g-key", model: "gemini-2.0-flash", maxTokens: 800, timeoutMs: 5000 }),
        fetchImpl: geminiFetch as unknown as typeof fetch
      })
    );

    const taRes = await geminiService.generateOutreach({
      businessName: "Example Car Service Centre",
      category: "Automobile Service",
      location: "Hosur, Tamil Nadu",
      hasWebsite: false,
      language: "Tamil",
      tone: "professional",
      channel: "whatsapp"
    });
    expect(taRes.outreach.language).toBe("Tamil");
    expect(taRes.outreach.requires_human_approval).toBe(true);

    const openaiCreate = vi.fn().mockResolvedValue({
      model: "gpt-4o-mini",
      choices: [
        {
          message: {
            content: JSON.stringify({
              language: "English",
              channel: "whatsapp",
              subject: null,
              message: "Hello Example Car Service Centre team in Hosur, we can build a clean website for your garage.",
              personalization_reasons: ["Missing website"],
              used_business_facts: ["Example Car Service Centre", "Hosur, Tamil Nadu"],
              requires_human_approval: true
            })
          }
        }
      ],
      usage: { prompt_tokens: 40, completion_tokens: 35, total_tokens: 75 }
    });

    const openaiService = new LLMService(
      new OpenAICompatibleProvider({
        configProvider: () => ({ apiKey: "sk-test", model: "gpt-4o-mini", maxTokens: 800, timeoutMs: 5000 }),
        clientFactory: () => ({ chat: { completions: { create: openaiCreate } } })
      })
    );

    const enRes = await openaiService.generateOutreach({
      businessName: "Example Car Service Centre",
      category: "Automobile Service",
      location: "Hosur, Tamil Nadu",
      hasWebsite: false,
      language: "English",
      tone: "professional",
      channel: "whatsapp"
    });
    expect(enRes.outreach.language).toBe("English");
    expect(enRes.outreach.requires_human_approval).toBe(true);
  });
});
