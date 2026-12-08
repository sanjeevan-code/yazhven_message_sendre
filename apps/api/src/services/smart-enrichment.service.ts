import { prisma } from "@leadflow/database";
import { validatePublicUrl, type FetchLike, type DnsLookupLike } from "./website-audit.service.js";
import dns from "node:dns/promises";

export interface EnrichmentSuggestionInput {
  fieldName: "phone" | "email" | "website" | "address" | "category" | "description" | "services";
  currentValue: string | null;
  suggestedValue: string;
  confidence: number;
  sourceName: string;
  sourceUrl?: string;
  evidence?: string;
}

export function identifyMissingFields(business: {
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: string | null;
  category?: string | null;
}): string[] {
  const missing: string[] = [];
  if (!business.phone?.trim()) missing.push("phone");
  if (!business.email?.trim()) missing.push("email");
  if (!business.website?.trim()) missing.push("website");
  if (!business.address?.trim()) missing.push("address");
  if (!business.category?.trim()) missing.push("category");
  return missing;
}

export async function discoverEnrichmentSuggestions(
  business: {
    id: string;
    name: string;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
    address?: string | null;
    category?: string | null;
  },
  options?: {
    fetchFn?: FetchLike;
    lookupFn?: DnsLookupLike;
  }
): Promise<{ suggestions: EnrichmentSuggestionInput[]; sourcesChecked: string[] }> {
  const fetchFn = options?.fetchFn ?? fetch;
  const lookupFn = options?.lookupFn ?? ((host: string) => dns.lookup(host, { all: true }));
  const suggestions: EnrichmentSuggestionInput[] = [];
  const sourcesChecked: string[] = [];

  if (business.website) {
    try {
      const validated = await validatePublicUrl(business.website, lookupFn);
      sourcesChecked.push("public_website");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const response = await fetchFn(validated.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "LeadFlow-Enricher/1.0 (+https://leadflow.local)",
          Accept: "text/html,application/xhtml+xml;q=0.9"
        }
      });
      clearTimeout(timer);

      if (response.ok) {
        const html = await response.text();

        // Phone discovery via tel: link
        if (!business.phone) {
          const telMatch = html.match(/href=["']tel:([^"']+)["']/i);
          if (telMatch && telMatch[1].trim().length >= 7) {
            suggestions.push({
              fieldName: "phone",
              currentValue: business.phone ?? null,
              suggestedValue: telMatch[1].trim(),
              confidence: 88,
              sourceName: "Public Website (tel: link)",
              sourceUrl: validated.toString(),
              evidence: telMatch[0]
            });
          }
        }

        // Email discovery via mailto: link
        if (!business.email) {
          const mailMatch = html.match(/href=["']mailto:([^"'?]+)["']/i);
          if (mailMatch && mailMatch[1].includes("@")) {
            suggestions.push({
              fieldName: "email",
              currentValue: business.email ?? null,
              suggestedValue: mailMatch[1].trim().toLowerCase(),
              confidence: 88,
              sourceName: "Public Website (mailto: link)",
              sourceUrl: validated.toString(),
              evidence: mailMatch[0]
            });
          }
        }

        // Business description via meta description
        const metaDescMatch = html.match(
          /<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']+)["'][^>]*>/i
        );
        if (metaDescMatch && metaDescMatch[1].trim().length > 15) {
          suggestions.push({
            fieldName: "description",
            currentValue: null,
            suggestedValue: metaDescMatch[1].trim().slice(0, 500),
            confidence: 80,
            sourceName: "Public Website (meta description)",
            sourceUrl: validated.toString(),
            evidence: metaDescMatch[1].trim().slice(0, 120)
          });
        }
      }
    } catch {
      // Website unreachable or blocked by SSRF; do not invent data
    }
  }

  return { suggestions, sourcesChecked };
}

export async function runAndPersistEnrichment(
  enrichmentJobId: string,
  businessId: string,
  options?: { fetchFn?: FetchLike; lookupFn?: DnsLookupLike }
) {
  const business = await prisma.business.findUnique({ where: { id: businessId } });
  if (!business) {
    throw new Error("Business not found");
  }

  const missingFields = identifyMissingFields(business);
  await prisma.leadEnrichmentJob.update({
    where: { id: enrichmentJobId },
    data: {
      status: "PROCESSING",
      missingFields,
      startedAt: new Date()
    }
  });

  const { suggestions, sourcesChecked } = await discoverEnrichmentSuggestions(business, options);

  return prisma.$transaction(async (tx) => {
    for (const s of suggestions) {
      await tx.leadEnrichmentSuggestion.create({
        data: {
          jobId: enrichmentJobId,
          businessId,
          fieldName: s.fieldName,
          currentValue: s.currentValue,
          suggestedValue: s.suggestedValue,
          confidence: s.confidence,
          sourceName: s.sourceName,
          sourceUrl: s.sourceUrl,
          evidence: s.evidence,
          status: "PENDING"
        }
      });
    }

    return tx.leadEnrichmentJob.update({
      where: { id: enrichmentJobId },
      data: {
        status: "COMPLETED",
        sourcesChecked,
        completedAt: new Date()
      },
      include: {
        suggestions: true
      }
    });
  });
}
