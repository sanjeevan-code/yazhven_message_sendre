import { z } from "zod";

export const OutreachOutputSchema = z.object({
  language: z.enum(["Tamil", "English"]),
  channel: z.enum(["whatsapp", "email"]),
  subject: z.string().nullable(),
  message: z.string().min(10),
  personalization_reasons: z.array(z.string()),
  used_business_facts: z.array(z.string()),
  requires_human_approval: z.literal(true).default(true)
});

export type OutreachOutput = z.infer<typeof OutreachOutputSchema>;

export const FollowupOutputSchema = z.object({
  language: z.enum(["Tamil", "English"]),
  channel: z.enum(["whatsapp", "email"]),
  subject: z.string().nullable(),
  message: z.string().min(10),
  followup_number: z.number().int().min(1),
  personalization_reasons: z.array(z.string()),
  requires_human_approval: z.boolean().default(true)
});

export type FollowupOutput = z.infer<typeof FollowupOutputSchema>;

export const DemoRecommendationOutputSchema = z.object({
  recommended_asset_ids: z.array(z.string()),
  reasoning: z.array(
    z.object({
      asset_id: z.string(),
      reason: z.string()
    })
  )
});

export type DemoRecommendationOutput = z.infer<typeof DemoRecommendationOutputSchema>;

export const PrioritizeLeadsOutputSchema = z.object({
  high_priority: z.array(
    z.object({
      business_id: z.string(),
      reason: z.string(),
      suggested_next_action: z.string()
    })
  ),
  medium_priority: z.array(
    z.object({
      business_id: z.string(),
      reason: z.string(),
      suggested_next_action: z.string()
    })
  ),
  low_priority: z.array(
    z.object({
      business_id: z.string(),
      reason: z.string(),
      suggested_next_action: z.string()
    })
  )
});

export type PrioritizeLeadsOutput = z.infer<typeof PrioritizeLeadsOutputSchema>;
