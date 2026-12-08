import { z } from "zod";
import { createActiveLLMProvider } from "../llm/provider.factory.js";
import type { LLMProvider } from "../llm/llm.types.js";

export type ReplyIntent =
  | "INTERESTED"
  | "NOT_INTERESTED"
  | "NEED_MORE_INFO"
  | "OBJECTION"
  | "OPT_OUT"
  | "OTHER";

export interface ReplyClassificationResult {
  intent: ReplyIntent;
  shouldStopAutomation: boolean;
  shouldSuppress: boolean;
  draftReply: string | null;
  requiresHumanApproval: true;
  usedLocalLlm: boolean;
}

const ReplyDraftSchema = z.object({
  intent: z.enum([
    "INTERESTED",
    "NOT_INTERESTED",
    "NEED_MORE_INFO",
    "OBJECTION",
    "OPT_OUT",
    "OTHER"
  ]),
  draft_reply: z.string().nullable()
});

const OPT_OUT_REGEX = /\b(stop|unsubscribe|opt\s*out|do\s*not\s*contact|remove\s*me|no\s*more\s*messages)\b/i;
const NOT_INTERESTED_REGEX = /\b(not\s*interested|no\s*thanks|don't\s*need)\b/i;
const INTEREST_REGEX = /\b(yes|interested|share\s*demo|call\s*me|book|let's\s*talk)\b/i;
const INFO_REGEX = /\b(more\s*info|details|price|cost|quote|how\s*much|\?)\b/i;
const OBJECTION_REGEX = /\b(expensive|too\s*costly|already\s*have|busy|later|not\s*now)\b/i;

export async function classifyAndDraftReply(
  params: {
    replyText: string;
    businessName: string;
    useLocalLlm?: boolean;
  },
  providerOverride?: LLMProvider
): Promise<ReplyClassificationResult> {
  const text = params.replyText.trim();

  // Deterministic opt-out detection always runs first for safety
  if (OPT_OUT_REGEX.test(text)) {
    return {
      intent: "OPT_OUT",
      shouldStopAutomation: true,
      shouldSuppress: true,
      draftReply: null,
      requiresHumanApproval: true,
      usedLocalLlm: false
    };
  }

  let intent: ReplyIntent = "OTHER";
  if (NOT_INTERESTED_REGEX.test(text)) intent = "NOT_INTERESTED";
  else if (INTEREST_REGEX.test(text)) intent = "INTERESTED";
  else if (INFO_REGEX.test(text)) intent = "NEED_MORE_INFO";
  else if (OBJECTION_REGEX.test(text)) intent = "OBJECTION";

  if (params.useLocalLlm) {
    const provider = providerOverride ?? createActiveLLMProvider();
    if (provider.isConfigured()) {
      try {
        const { data } = await provider.generateStructured(
          {
            messages: [
              {
                role: "system",
                content:
                  'Classify the customer reply into INTERESTED, OBJECTION, OPT_OUT, QUESTION, or OTHER and draft a polite short reply for human review. Return ONLY JSON: {"intent":"...","draft_reply":"..."}'
              },
              {
                role: "user",
                content: `Business: ${params.businessName}\nReply: ${text}`
              }
            ],
            maxTokens: 250
          },
          ReplyDraftSchema
        );

        const isOptOut = data.intent === "OPT_OUT";
        return {
          intent: data.intent,
          shouldStopAutomation: true,
          shouldSuppress: isOptOut,
          draftReply: isOptOut ? null : data.draft_reply,
          requiresHumanApproval: true,
          usedLocalLlm: true
        };
      } catch {
        // Fall through to deterministic draft if local LLM is offline
      }
    }
  }

  const deterministicDraft =
    intent === "INTERESTED"
      ? `Thank you for your reply, ${params.businessName} team! Shall we share a quick demo tailored to your business?`
      : intent === "OBJECTION"
        ? `Thank you for letting us know, ${params.businessName} team. Would you like us to share a simple starter option with no obligation?`
        : `Thank you for your message, ${params.businessName} team. How can we best assist you?`;

  return {
    intent,
    shouldStopAutomation: true,
    shouldSuppress: false,
    draftReply: deterministicDraft,
    requiresHumanApproval: true,
    usedLocalLlm: false
  };
}
