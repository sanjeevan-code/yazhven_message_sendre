import { GeminiProvider } from "./gemini.provider.js";
import { HuggingFaceProvider } from "./huggingface.provider.js";
import { getActiveProviderType } from "./llm.config.js";
import type { LLMProvider, LLMProviderType } from "./llm.types.js";
import { LocalLLMProvider } from "./local.provider.js";
import { OpenAICompatibleProvider } from "./openai.provider.js";

/**
 * Selects and initializes only the explicitly configured LLM provider.
 * Never silently falls back to a paid cloud provider on failure.
 */
export function createActiveLLMProvider(providerOverride?: LLMProviderType): LLMProvider {
  const selected = providerOverride ?? getActiveProviderType();

  switch (selected) {
    case "local":
      return new LocalLLMProvider();
    case "gemini":
      return new GeminiProvider();
    case "openai":
      return new OpenAICompatibleProvider();
    case "huggingface":
    default:
      return new HuggingFaceProvider();
  }
}
