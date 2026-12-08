import { env } from "../../config/env.js";
import type { LLMProviderType } from "./llm.types.js";

export interface LocalLLMConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  contextLength: number;
  maxConcurrent: number;
  maxTokens: number;
  timeoutMs: number;
}

export function getLocalLLMConfig(): LocalLLMConfig {
  return {
    enabled: env.LOCAL_LLM_ENABLED,
    baseUrl: env.LOCAL_LLM_BASE_URL.replace(/\/+$/, ""),
    model: env.LOCAL_LLM_MODEL.trim(),
    contextLength: env.LOCAL_LLM_CONTEXT_LENGTH,
    maxConcurrent: env.LOCAL_LLM_MAX_CONCURRENT,
    maxTokens: env.HF_MAX_TOKENS,
    timeoutMs: env.LOCAL_LLM_TIMEOUT_MS
  };
}

export interface HuggingFaceConfig {
  enabled: boolean;
  token: string;
  model: string;
  baseUrl: string;
  maxTokens: number;
  timeoutMs: number;
}

export interface GeminiConfig {
  apiKey: string;
  model: string;
  maxTokens: number;
  timeoutMs: number;
}

export interface OpenAIConfig {
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxTokens: number;
  timeoutMs: number;
}

export function getActiveProviderType(): LLMProviderType {
  return env.LLM_PROVIDER;
}

export function getHuggingFaceConfig(): HuggingFaceConfig {
  return {
    enabled: env.HF_ENABLED,
    token: (env.HF_TOKEN ?? "").trim(),
    model: env.HF_MODEL,
    baseUrl: env.HF_BASE_URL,
    maxTokens: env.HF_MAX_TOKENS,
    timeoutMs: env.HF_TIMEOUT_MS
  };
}

export function getGeminiConfig(): GeminiConfig {
  return {
    apiKey: (env.GEMINI_API_KEY ?? "").trim(),
    model: env.GEMINI_MODEL,
    maxTokens: env.HF_MAX_TOKENS,
    timeoutMs: env.HF_TIMEOUT_MS
  };
}

export function getOpenAIConfig(): OpenAIConfig {
  return {
    apiKey: (env.OPENAI_API_KEY ?? "").trim(),
    model: env.OPENAI_MODEL,
    baseUrl: env.OPENAI_BASE_URL?.trim() || undefined,
    maxTokens: env.HF_MAX_TOKENS,
    timeoutMs: env.HF_TIMEOUT_MS
  };
}
