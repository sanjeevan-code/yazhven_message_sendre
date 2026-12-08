import { describe, it, expect, vi } from "vitest";
import { WEBSITE_AUDIT_QUEUE_NAME, SMART_ENRICHMENT_QUEUE_NAME } from "@leadflow/shared";
import { buildApp } from "../app.js";
import { websiteAuditQueue } from "../queues/website-audit.queue.js";
import { smartEnrichmentQueue } from "../queues/smart-enrichment.queue.js";
import {
  discoverEnrichmentSuggestions,
  identifyMissingFields
} from "../services/smart-enrichment.service.js";

const publicDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

describe("P6.1.1 BullMQ Website Audits & P6.2 Smart Lead Enrichment", () => {
  it("configures dedicated BullMQ queues for website audits and smart enrichment", () => {
    expect(websiteAuditQueue.name).toBe(WEBSITE_AUDIT_QUEUE_NAME);
    expect(smartEnrichmentQueue.name).toBe(SMART_ENRICHMENT_QUEUE_NAME);
  });

  it("identifies missing business fields accurately", () => {
    expect(
      identifyMissingFields({
        phone: null,
        email: "",
        website: "https://example.com",
        address: "123 Main St",
        category: "Dental"
      })
    ).toEqual(["phone", "email"]);
  });

  it("discovers verifiable phone, email, and description from public website without inventing data", async () => {
    const html = `
      <html>
        <head>
          <meta name="description" content="Trusted dental clinic offering cleanings and implants." />
        </head>
        <body>
          <a href="tel:+15551234567">Call</a>
          <a href="mailto:hello@exampleclinic.com">Email</a>
        </body>
      </html>
    `;
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(html, { status: 200, headers: { "content-type": "text/html" } })
    );

    const { suggestions, sourcesChecked } = await discoverEnrichmentSuggestions(
      {
        id: "biz-1",
        name: "Example Clinic",
        website: "https://exampleclinic.com",
        phone: null,
        email: null
      },
      { fetchFn: mockFetch as unknown as typeof fetch, lookupFn: publicDnsLookup }
    );

    expect(sourcesChecked).toContain("public_website");
    expect(suggestions.find((s) => s.fieldName === "phone")?.suggestedValue).toBe("+15551234567");
    expect(suggestions.find((s) => s.fieldName === "email")?.suggestedValue).toBe(
      "hello@exampleclinic.com"
    );
    expect(suggestions.find((s) => s.fieldName === "description")?.confidence).toBe(80);
  });

  it("never invents data when website is blocked by SSRF protection", async () => {
    const { suggestions } = await discoverEnrichmentSuggestions(
      {
        id: "biz-2",
        name: "Localhost Biz",
        website: "http://127.0.0.1:8080"
      },
      { lookupFn: publicDnsLookup }
    );
    expect(suggestions).toEqual([]);
  });

  it("requires authentication on enrichment and queue status endpoints", async () => {
    const app = await buildApp();
    const res1 = await app.inject({ method: "GET", url: "/api/v1/enrichment/biz-1" });
    expect(res1.statusCode).toBe(401);

    const res2 = await app.inject({ method: "GET", url: "/api/v1/website-audits/queue/status" });
    expect(res2.statusCode).toBe(401);
    await app.close();
  });
});
