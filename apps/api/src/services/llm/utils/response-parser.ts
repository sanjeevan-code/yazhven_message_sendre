import type { z } from "zod";
import { LLMProviderError } from "../llm.types.js";

/**
 * Extracts JSON from raw LLM output (handling optional markdown code fences)
 * and validates it against a Zod schema.
 */
export function parseStructuredJson<T>(rawContent: string, schema: z.ZodType<T>): T {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new LLMProviderError("LLM returned an empty response", "INVALID_RESPONSE", 502, false);
  }

  let jsonCandidate = trimmed;
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch && fencedMatch[1]) {
    jsonCandidate = fencedMatch[1].trim();
  } else {
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      jsonCandidate = trimmed.slice(firstBrace, lastBrace + 1);
    }
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(jsonCandidate);
  } catch {
    throw new LLMProviderError(
      "LLM response could not be parsed as valid JSON",
      "INVALID_RESPONSE",
      502,
      false
    );
  }

  const validated = schema.safeParse(parsedUnknown);
  if (!validated.success) {
    throw new LLMProviderError(
      `LLM JSON failed schema validation: ${validated.error.issues.map((i) => i.message).join("; ")}`,
      "INVALID_RESPONSE",
      502,
      false
    );
  }

  return validated.data;
}
