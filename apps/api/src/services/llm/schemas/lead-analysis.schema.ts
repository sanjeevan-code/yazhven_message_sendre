import { z } from "zod";

export const LeadAnalysisOutputSchema = z.object({
  business_summary: z.string().min(10),
  potential_website_requirement: z.enum(["HIGH", "MEDIUM", "LOW", "ALREADY_HAS_WEBSITE"]),
  possible_digital_services: z.array(z.string()).min(1).max(8),
  lead_quality_explanation: z.string().min(10),
  suggested_approach: z.string().min(10),
  confidence_score: z.number().min(0).max(1),
  known_facts: z.array(z.string()),
  assumptions: z.array(z.string())
});

export type LeadAnalysisOutput = z.infer<typeof LeadAnalysisOutputSchema>;
