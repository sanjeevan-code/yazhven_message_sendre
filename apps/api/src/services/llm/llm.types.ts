import type { z } from "zod";

export type LLMProviderType = "local" | "huggingface" | "gemini" | "openai";

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface TokenUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

export interface LLMCompletionRequest {
  messages: LLMMessage[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LLMCompletionResponse {
  content: string;
  model: string;
  usage: TokenUsage;
}

export interface ProviderStatus {
  provider: LLMProviderType;
  model: string;
  enabled: boolean;
  configured: boolean;
  baseUrl?: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface ProviderUsageStats {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  totalTokens: number;
}

export interface LLMProvider {
  readonly name: LLMProviderType;
  isConfigured(): boolean;
  generateText(request: LLMCompletionRequest): Promise<LLMCompletionResponse>;
  generateStructured<T>(
    request: LLMCompletionRequest,
    schema: z.ZodType<T>
  ): Promise<{ data: T; response: LLMCompletionResponse }>;
  getStatus(): ProviderStatus;
  getUsage(): ProviderUsageStats;
}

export type LLMErrorCode =
  | "LLM_DISABLED"
  | "MISSING_TOKEN"
  | "AUTH_FAILED"
  | "MODEL_UNAVAILABLE"
  | "INSUFFICIENT_CREDITS"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "INVALID_RESPONSE"
  | "PROVIDER_ERROR";

export class LLMProviderError extends Error {
  public readonly code: LLMErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;

  constructor(message: string, code: LLMErrorCode, statusCode = 502, retryable = false) {
    super(message);
    this.name = "LLMProviderError";
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}
