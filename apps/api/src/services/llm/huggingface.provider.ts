import OpenAI from "openai";
import type { z } from "zod";
import { getHuggingFaceConfig, type HuggingFaceConfig } from "./llm.config.js";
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

export interface OpenAIClientLike {
  chat: {
    completions: {
      create: (
        params: {
          model: string;
          messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
          max_tokens?: number;
          temperature?: number;
        },
        options?: { signal?: AbortSignal }
      ) => Promise<{
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        } | null;
      }>;
    };
  };
}

function classifyProviderError(err: unknown): LLMProviderError {
  if (err instanceof LLMProviderError) {
    return err;
  }

  const anyErr = err as { status?: number; code?: string; name?: string; message?: string };
  const message = anyErr?.message || "Unknown Hugging Face provider error";

  if (anyErr?.name === "AbortError" || anyErr?.code === "ETIMEDOUT" || /timeout|aborted/i.test(message)) {
    return new LLMProviderError("Hugging Face inference request timed out", "TIMEOUT", 504, true);
  }

  const status = anyErr?.status;
  if (status === 401 || status === 403) {
    return new LLMProviderError("Hugging Face authentication failed. Check HF_TOKEN.", "AUTH_FAILED", 401, false);
  }

  if (status === 402) {
    return new LLMProviderError(
      "Hugging Face Inference Providers credits exhausted (HTTP 402). Add pre-paid credits or upgrade to PRO.",
      "INSUFFICIENT_CREDITS",
      402,
      false
    );
  }

  if (status === 404 || status === 422) {
    return new LLMProviderError(`Configured Hugging Face model unavailable: ${message}`, "MODEL_UNAVAILABLE", 400, false);
  }

  if (status === 400) {
    return new LLMProviderError(`Invalid LLM request: ${message}`, "PROVIDER_ERROR", 400, false);
  }

  if (status === 429) {
    return new LLMProviderError("Hugging Face rate limit reached. Please retry shortly.", "RATE_LIMITED", 429, true);
  }

  if (status && status >= 500) {
    return new LLMProviderError(`Hugging Face upstream error (${status}): ${message}`, "PROVIDER_ERROR", 502, true);
  }

  return new LLMProviderError(message, "PROVIDER_ERROR", 502, true);
}

export class HuggingFaceProvider implements LLMProvider {
  public readonly name = "huggingface" as const;
  private readonly configProvider: () => HuggingFaceConfig;
  private readonly clientFactory: (config: HuggingFaceConfig) => OpenAIClientLike;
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
    configProvider?: () => HuggingFaceConfig;
    clientFactory?: (config: HuggingFaceConfig) => OpenAIClientLike;
    retryBaseDelayMs?: number;
  }) {
    this.configProvider = options?.configProvider ?? getHuggingFaceConfig;
    this.clientFactory =
      options?.clientFactory ??
      ((cfg) =>
        new OpenAI({
          apiKey: cfg.token,
          baseURL: cfg.baseUrl,
          timeout: cfg.timeoutMs,
          maxRetries: 0
        }) as unknown as OpenAIClientLike);
    this.retryBaseDelayMs = options?.retryBaseDelayMs ?? 1000;
  }

  public isConfigured(): boolean {
    const cfg = this.configProvider();
    return cfg.enabled && cfg.token.length > 0;
  }

  public getStatus(): ProviderStatus {
    const cfg = this.configProvider();
    return {
      provider: this.name,
      model: cfg.model,
      enabled: cfg.enabled,
      configured: this.isConfigured(),
      baseUrl: cfg.baseUrl,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      lastErrorAt: this.lastErrorAt
    };
  }

  public getUsage(): ProviderUsageStats {
    return { ...this.usage };
  }

  public async generateText(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    return this.completeChat(request);
  }

  public async generateStructured<T>(
    request: LLMCompletionRequest,
    schema: z.ZodType<T>
  ): Promise<{ data: T; response: LLMCompletionResponse }> {
    const response = await this.generateText(request);
    const data = parseStructuredJson(response.content, schema);
    return { data, response };
  }

  public async completeChat(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const cfg = this.configProvider();
    this.usage.totalRequests += 1;

    if (!cfg.enabled) {
      const err = new LLMProviderError("Hugging Face LLM module is disabled (HF_ENABLED=false)", "LLM_DISABLED", 503, false);
      this.recordError(err);
      throw err;
    }

    if (!cfg.token) {
      const err = new LLMProviderError("Hugging Face token (HF_TOKEN) is not configured on the server", "MISSING_TOKEN", 503, false);
      this.recordError(err);
      throw err;
    }

    const client = this.clientFactory(cfg);
    const model = request.model || cfg.model;
    const maxTokens = request.maxTokens ?? cfg.maxTokens;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), cfg.timeoutMs);

      try {
        const completion = await client.chat.completions.create(
          {
            model,
            messages: request.messages,
            max_tokens: maxTokens,
            temperature: request.temperature ?? 0.3
          },
          { signal: controller.signal }
        );

        const content = completion.choices?.[0]?.message?.content ?? "";
        if (!content.trim()) {
          throw new LLMProviderError("Hugging Face returned an empty completion", "INVALID_RESPONSE", 502, false);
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
        const classified = classifyProviderError(err);
        if (!classified.retryable || attempt === maxAttempts) {
          this.recordError(classified);
          throw classified;
        }
        const backoffMs = this.retryBaseDelayMs * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    const fallbackErr = new LLMProviderError("Inference failed", "PROVIDER_ERROR", 502, false);
    this.recordError(fallbackErr);
    throw fallbackErr;
  }

  private recordError(err: LLMProviderError): void {
    this.usage.failedRequests += 1;
    this.lastError = err.message;
    this.lastErrorAt = new Date().toISOString();
  }
}
