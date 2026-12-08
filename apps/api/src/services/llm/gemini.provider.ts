import type { z } from "zod";
import { getGeminiConfig, type GeminiConfig } from "./llm.config.js";
import {
  LLMProviderError,
  type LLMCompletionRequest,
  type LLMCompletionResponse,
  type LLMProvider,
  type ProviderStatus,
  type ProviderUsageStats
} from "./llm.types.js";
import { parseStructuredJson } from "./utils/response-parser.js";

interface GeminiApiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: { code?: number; message?: string; status?: string };
}

export class GeminiProvider implements LLMProvider {
  public readonly name = "gemini" as const;
  private readonly configProvider: () => GeminiConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly retryBaseDelayMs: number;
  private usage: ProviderUsageStats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    totalTokens: 0
  };
  private lastSuccessAt: string | null = null;
  private lastError: string | null = null;
  private lastErrorAt: string | null = null;

  constructor(options?: {
    configProvider?: () => GeminiConfig;
    fetchImpl?: typeof fetch;
    retryBaseDelayMs?: number;
  }) {
    this.configProvider = options?.configProvider ?? getGeminiConfig;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.retryBaseDelayMs = options?.retryBaseDelayMs ?? 1000;
  }

  public isConfigured(): boolean {
    return this.configProvider().apiKey.length > 0;
  }

  public getStatus(): ProviderStatus {
    const cfg = this.configProvider();
    return {
      provider: this.name,
      model: cfg.model,
      enabled: true,
      configured: this.isConfigured(),
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      lastErrorAt: this.lastErrorAt
    };
  }

  public getUsage(): ProviderUsageStats {
    return { ...this.usage };
  }

  public async generateText(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const cfg = this.configProvider();
    this.usage.totalRequests += 1;

    if (!cfg.apiKey) {
      const err = new LLMProviderError("GEMINI_API_KEY is not configured on the server", "MISSING_TOKEN", 503, false);
      this.recordError(err);
      throw err;
    }

    const model = request.model || cfg.model;
    const systemText = request.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n");
    const contents = request.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), cfg.timeoutMs);

      try {
        const response = await this.fetchImpl(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cfg.apiKey
          },
          body: JSON.stringify({
            ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
            contents,
            generationConfig: {
              maxOutputTokens: request.maxTokens ?? cfg.maxTokens,
              temperature: request.temperature ?? 0.3
            }
          }),
          signal: controller.signal
        });

        if (response.status === 401 || response.status === 403) {
          throw new LLMProviderError("Gemini API authentication failed. Check GEMINI_API_KEY.", "AUTH_FAILED", 401, false);
        }
        if (response.status === 404) {
          throw new LLMProviderError(`Gemini model "${model}" not found`, "MODEL_UNAVAILABLE", 400, false);
        }
        if (response.status === 429) {
          throw new LLMProviderError("Gemini API rate limit reached.", "RATE_LIMITED", 429, true);
        }
        if (!response.ok) {
          throw new LLMProviderError(`Gemini API failed with HTTP ${response.status}`, "PROVIDER_ERROR", 502, response.status >= 500);
        }

        const payload = (await response.json()) as GeminiApiResponse;
        const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        if (!text.trim()) {
          throw new LLMProviderError("Gemini returned an empty completion", "INVALID_RESPONSE", 502, false);
        }

        const promptTokens = payload.usageMetadata?.promptTokenCount ?? null;
        const completionTokens = payload.usageMetadata?.candidatesTokenCount ?? null;
        const totalTokens = payload.usageMetadata?.totalTokenCount ?? null;

        this.usage.successfulRequests += 1;
        this.usage.totalTokens += totalTokens ?? 0;
        this.lastSuccessAt = new Date().toISOString();

        return {
          content: text,
          model,
          usage: { promptTokens, completionTokens, totalTokens }
        };
      } catch (err) {
        const classified = this.classifyError(err);
        if (!classified.retryable || attempt === maxAttempts) {
          this.recordError(classified);
          throw classified;
        }
        await new Promise((resolve) => setTimeout(resolve, this.retryBaseDelayMs * Math.pow(2, attempt - 1)));
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    const fallback = new LLMProviderError("Gemini inference failed", "PROVIDER_ERROR", 502, false);
    this.recordError(fallback);
    throw fallback;
  }

  public async generateStructured<T>(
    request: LLMCompletionRequest,
    schema: z.ZodType<T>
  ): Promise<{ data: T; response: LLMCompletionResponse }> {
    const response = await this.generateText(request);
    const data = parseStructuredJson(response.content, schema);
    return { data, response };
  }

  private classifyError(err: unknown): LLMProviderError {
    if (err instanceof LLMProviderError) return err;
    const anyErr = err as { name?: string; code?: string; message?: string };
    const msg = anyErr?.message || "Gemini request error";
    if (anyErr?.name === "AbortError" || anyErr?.code === "ETIMEDOUT" || /timeout|aborted/i.test(msg)) {
      return new LLMProviderError("Gemini API request timed out", "TIMEOUT", 504, true);
    }
    return new LLMProviderError(msg, "PROVIDER_ERROR", 502, true);
  }

  private recordError(err: LLMProviderError): void {
    this.usage.failedRequests += 1;
    this.lastError = err.message;
    this.lastErrorAt = new Date().toISOString();
  }
}
