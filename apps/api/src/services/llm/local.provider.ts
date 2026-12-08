import os from "node:os";
import type { z } from "zod";
import { getLocalLLMConfig, type LocalLLMConfig } from "./llm.config.js";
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

export interface LocalRuntimeDiagnostics {
  runtimeReachable: boolean;
  runtimeType: "llama.cpp-openai-compatible";
  installedModels: string[];
  selectedModelAvailable: boolean;
  cpuModel: string;
  cpuCores: number;
  totalMemoryMb: number;
  freeMemoryMb: number;
  maxConcurrent: number;
  activeRequests: number;
}

interface CacheEntry {
  response: LLMCompletionResponse;
  expiresAt: number;
}

export class LocalLLMProvider implements LLMProvider {
  public readonly name = "local" as const;
  private readonly configProvider: () => LocalLLMConfig;
  private readonly fetchImpl: typeof fetch;
  private activeRequests = 0;
  private cache = new Map<string, CacheEntry>();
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
    configProvider?: () => LocalLLMConfig;
    fetchImpl?: typeof fetch;
  }) {
    this.configProvider = options?.configProvider ?? getLocalLLMConfig;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    const cfg = this.configProvider();
    return cfg.enabled && cfg.baseUrl.length > 0 && cfg.model.length > 0;
  }

  public getStatus(): ProviderStatus {
    const cfg = this.configProvider();
    return {
      provider: this.name,
      model: cfg.model || "(not set)",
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

  public async detectRuntimeHealth(): Promise<LocalRuntimeDiagnostics> {
    const cfg = this.configProvider();
    const cpus = os.cpus();
    const systemInfo = {
      cpuModel: cpus[0]?.model ?? "Unknown CPU",
      cpuCores: cpus.length,
      totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
      maxConcurrent: cfg.maxConcurrent,
      activeRequests: this.activeRequests
    };

    if (!cfg.enabled) {
      return {
        runtimeReachable: false,
        runtimeType: "llama.cpp-openai-compatible",
        installedModels: [],
        selectedModelAvailable: false,
        ...systemInfo
      };
    }

    const installedModels: string[] = [];
    let runtimeReachable = false;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);

    try {
      const modelsRes = await this.fetchImpl(`${cfg.baseUrl}/models`, {
        method: "GET",
        signal: controller.signal
      });
      if (modelsRes.ok) {
        runtimeReachable = true;
        const body = (await modelsRes.json()) as { data?: Array<{ id?: string }> };
        for (const m of body.data ?? []) {
          if (m.id) installedModels.push(m.id);
        }
      }
    } catch {
      try {
        const origin = cfg.baseUrl.replace(/\/v1$/, "");
        const healthRes = await this.fetchImpl(`${origin}/health`, {
          method: "GET",
          signal: controller.signal
        });
        runtimeReachable = healthRes.ok;
      } catch {
        runtimeReachable = false;
      }
    } finally {
      clearTimeout(timeout);
    }

    const selectedModelAvailable =
      Boolean(cfg.model) &&
      installedModels.some(
        (m) => m === cfg.model || m.toLowerCase().includes(cfg.model.toLowerCase())
      );

    return {
      runtimeReachable,
      runtimeType: "llama.cpp-openai-compatible",
      installedModels,
      selectedModelAvailable,
      ...systemInfo
    };
  }

  public async generateText(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const cfg = this.configProvider();
    this.usage.totalRequests += 1;

    if (!cfg.enabled) {
      const err = new LLMProviderError(
        "Local LLM is disabled (LOCAL_LLM_ENABLED=false)",
        "LLM_DISABLED",
        503,
        false
      );
      this.recordError(err);
      throw err;
    }

    const model = request.model || cfg.model;
    if (!model) {
      const err = new LLMProviderError(
        "LOCAL_LLM_MODEL is not configured",
        "MISSING_TOKEN",
        503,
        false
      );
      this.recordError(err);
      throw err;
    }

    const cacheKey = JSON.stringify({ model, messages: request.messages });
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      this.usage.successfulRequests += 1;
      return cached.response;
    }

    if (this.activeRequests >= cfg.maxConcurrent) {
      const err = new LLMProviderError(
        `Local LLM concurrency limit reached (${cfg.maxConcurrent}). Please wait for the active inference to finish.`,
        "RATE_LIMITED",
        429,
        true
      );
      this.recordError(err);
      throw err;
    }

    this.activeRequests += 1;
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), cfg.timeoutMs);

    try {
      const response = await this.fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          messages: request.messages,
          max_tokens: request.maxTokens ?? cfg.maxTokens,
          temperature: request.temperature ?? 0.3,
          options: {
            num_ctx: cfg.contextLength
          }
        }),
        signal: controller.signal
      });

      if (response.status === 404) {
        throw new LLMProviderError(
          `Local model "${model}" is not installed in the local runtime. Pull it first (e.g., ollama pull ${model}).`,
          "MODEL_UNAVAILABLE",
          400,
          false
        );
      }

      if (!response.ok) {
        throw new LLMProviderError(
          `Local LLM runtime returned HTTP ${response.status}`,
          "PROVIDER_ERROR",
          502,
          false
        );
      }

      const payload = (await response.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };

      const content = payload.choices?.[0]?.message?.content ?? "";
      if (!content.trim()) {
        throw new LLMProviderError(
          "Local LLM returned an empty completion",
          "INVALID_RESPONSE",
          502,
          false
        );
      }

      const usage = extractTokenUsage(payload.usage);
      const result: LLMCompletionResponse = {
        content,
        model: payload.model || model,
        usage
      };

      this.usage.successfulRequests += 1;
      this.usage.totalTokens += usage.totalTokens ?? 0;
      this.lastSuccessAt = new Date().toISOString();

      this.cache.set(cacheKey, {
        response: result,
        expiresAt: Date.now() + 5 * 60 * 1000
      });

      return result;
    } catch (err) {
      if (err instanceof LLMProviderError) {
        this.recordError(err);
        throw err;
      }
      const anyErr = err as { name?: string; message?: string; code?: string };
      const msg = anyErr?.message || "Local LLM connection error";
      const classified =
        anyErr?.name === "AbortError" || /timeout|aborted/i.test(msg)
          ? new LLMProviderError("Local LLM inference timed out", "TIMEOUT", 504, false)
          : new LLMProviderError(
              `Local LLM runtime unavailable at ${cfg.baseUrl}. Ensure Ollama or llama.cpp server is running.`,
              "PROVIDER_ERROR",
              503,
              false
            );
      this.recordError(classified);
      throw classified;
    } finally {
      clearTimeout(timeoutHandle);
      this.activeRequests = Math.max(0, this.activeRequests - 1);
    }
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
