import OpenAI from "openai";
import type { z } from "zod";
import type { OpenAIClientLike } from "./huggingface.provider.js";
import { getOpenAIConfig, type OpenAIConfig } from "./llm.config.js";
import {
  LLMProviderError,
  type LLMCompletionRequest,
  type LLMCompletionResponse,
  type LLMProvider,
  type ProviderStatus,
  type ProviderUsageStats
} from "./llm.types.js";
import { parseStructuredJson } from "./utils/response-parser.js";
import { extractTokenUsage } from "./utils/token-usage.js";

function classifyOpenAIError(err: unknown): LLMProviderError {
  if (err instanceof LLMProviderError) return err;
  const anyErr = err as { status?: number; code?: string; name?: string; message?: string };
  const message = anyErr?.message || "Unknown OpenAI-compatible provider error";

  if (anyErr?.name === "AbortError" || anyErr?.code === "ETIMEDOUT" || /timeout|aborted/i.test(message)) {
    return new LLMProviderError("OpenAI-compatible request timed out", "TIMEOUT", 504, true);
  }
  if (anyErr?.status === 401 || anyErr?.status === 403) {
    return new LLMProviderError("OpenAI-compatible authentication failed. Check OPENAI_API_KEY.", "AUTH_FAILED", 401, false);
  }
  if (anyErr?.status === 402) {
    return new LLMProviderError("OpenAI-compatible account has insufficient credits (HTTP 402).", "INSUFFICIENT_CREDITS", 402, false);
  }
  if (anyErr?.status === 404) {
    return new LLMProviderError(`OpenAI-compatible model unavailable: ${message}`, "MODEL_UNAVAILABLE", 400, false);
  }
  if (anyErr?.status === 429) {
    return new LLMProviderError("OpenAI-compatible rate limit reached.", "RATE_LIMITED", 429, true);
  }
  return new LLMProviderError(message, "PROVIDER_ERROR", 502, (anyErr?.status ?? 500) >= 500);
}

export class OpenAICompatibleProvider implements LLMProvider {
  public readonly name = "openai" as const;
  private readonly configProvider: () => OpenAIConfig;
  private readonly clientFactory: (cfg: OpenAIConfig) => OpenAIClientLike;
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
    configProvider?: () => OpenAIConfig;
    clientFactory?: (cfg: OpenAIConfig) => OpenAIClientLike;
    retryBaseDelayMs?: number;
  }) {
    this.configProvider = options?.configProvider ?? getOpenAIConfig;
    this.clientFactory =
      options?.clientFactory ??
      ((cfg) =>
        new OpenAI({
          apiKey: cfg.apiKey,
          ...(cfg.baseUrl ? { baseURL: cfg.baseUrl } : {}),
          timeout: cfg.timeoutMs,
          maxRetries: 0
        }) as unknown as OpenAIClientLike);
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
      baseUrl: cfg.baseUrl ?? "https://api.openai.com/v1",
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
      const err = new LLMProviderError("OPENAI_API_KEY is not configured on the server", "MISSING_TOKEN", 503, false);
      this.recordError(err);
      throw err;
    }

    const client = this.clientFactory(cfg);
    const model = request.model || cfg.model;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), cfg.timeoutMs);

      try {
        const completion = await client.chat.completions.create(
          {
            model,
            messages: request.messages,
            max_tokens: request.maxTokens ?? cfg.maxTokens,
            temperature: request.temperature ?? 0.3
          },
          { signal: controller.signal }
        );

        const content = completion.choices?.[0]?.message?.content ?? "";
        if (!content.trim()) {
          throw new LLMProviderError("OpenAI-compatible provider returned an empty completion", "INVALID_RESPONSE", 502, false);
        }

        const tokenUsage = extractTokenUsage(completion.usage);
        this.usage.successfulRequests += 1;
        this.usage.totalTokens += tokenUsage.totalTokens ?? 0;
        this.lastSuccessAt = new Date().toISOString();

        return {
          content,
          model: completion.model || model,
          usage: tokenUsage
        };
      } catch (err) {
        const classified = classifyOpenAIError(err);
        if (!classified.retryable || attempt === maxAttempts) {
          this.recordError(classified);
          throw classified;
        }
        await new Promise((resolve) => setTimeout(resolve, this.retryBaseDelayMs * Math.pow(2, attempt - 1)));
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    const fallback = new LLMProviderError("OpenAI-compatible inference failed", "PROVIDER_ERROR", 502, false);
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

  private recordError(err: LLMProviderError): void {
    this.usage.failedRequests += 1;
    this.lastError = err.message;
    this.lastErrorAt = new Date().toISOString();
  }
}
