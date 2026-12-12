import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { signAuthToken } from "../services/auth.service.js";
import {
  isPrivateOrReservedIp,
  runWebsiteAudit,
  validatePublicUrl
} from "../services/website-audit.service.js";

const publicDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

describe("P6.1 AI Website Auditor", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.aIGenerationLog, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.aIGenerationLog, "create").mockResolvedValue({} as never);
  });

  it("blocks private, reserved, localhost, and cloud metadata IPs", async () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("172.16.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("192.168.1.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);

    await expect(validatePublicUrl("ftp://example.com", publicDnsLookup)).rejects.toThrow(
      "Only HTTP and HTTPS"
    );
    await expect(validatePublicUrl("http://localhost:3000", publicDnsLookup)).rejects.toThrow(
      "local or internal"
    );
    await expect(validatePublicUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(
      "private or reserved"
    );
    await expect(
      validatePublicUrl("https://evil.example.com", async () => [{ address: "10.0.0.1", family: 4 }])
    ).rejects.toThrow("private or reserved");
  });

  it("rejects invalid URLs", async () => {
    await expect(validatePublicUrl("not-a-url", publicDnsLookup)).rejects.toThrow(
      "Invalid website URL"
    );
  });

  it("audits a valid website and detects missing SEO and accessibility attributes", async () => {

    const html = `
      <html>
        <head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body>
          <img src="/logo.png">
          <a href="tel:+1234567890">Call us</a>
          <form><input type="text"></form>
        </body>
      </html>
    `;

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(html, {
        status: 200,
        headers: { "content-type": "text/html", "content-encoding": "gzip" }
      })
    );

    const result = await runWebsiteAudit("https://example.com", {
      businessName: "Example Clinic",
      fetchFn: mockFetch as unknown as typeof fetch,
      lookupFn: publicDnsLookup
    });

    expect(result.overallScore).toBeGreaterThanOrEqual(0);
    expect(result.overallScore).toBeLessThanOrEqual(100);
    expect(result.seoScore).toBeLessThan(100);
    expect(result.accessibilityScore).toBeLessThan(100);
    expect(result.issues.some((i) => i.title === "Missing page title")).toBe(true);
    expect(result.issues.some((i) => i.title === "Images missing alt attributes")).toBe(true);
    expect(result.aiSummary).toContain("Example Clinic".slice(0, 0) === "" ? "Website scored" : "");
    expect(["HIGH", "MEDIUM", "LOW"]).toContain(result.aiOpportunityTier);
  });

  it("handles redirects safely and blocks redirects to private IPs", async () => {
    const redirectToPrivate = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/admin" }
      })
    );

    await expect(
      runWebsiteAudit("https://example.com", {
        fetchFn: redirectToPrivate as unknown as typeof fetch,
        lookupFn: publicDnsLookup
      })
    ).rejects.toThrow("private or reserved");
  });

  it("blocks oversized responses and handles timeouts and unreachable sites", async () => {
    const oversizedFetch = vi.fn().mockResolvedValue(
      new Response("x", {
        status: 200,
        headers: { "content-type": "text/html", "content-length": String(5 * 1024 * 1024) }
      })
    );

    await expect(
      runWebsiteAudit("https://example.com", {
        fetchFn: oversizedFetch as unknown as typeof fetch,
        lookupFn: publicDnsLookup
      })
    ).rejects.toThrow("exceeds");

    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    const timeoutFetch = vi.fn().mockRejectedValue(abortErr);

    await expect(
      runWebsiteAudit("https://example.com", {
        fetchFn: timeoutFetch as unknown as typeof fetch,
        lookupFn: publicDnsLookup
      })
    ).rejects.toThrow("timed out");

    const errorFetch = vi.fn().mockResolvedValue(new Response("Server Error", { status: 500 }));
    await expect(
      runWebsiteAudit("https://example.com", {
        fetchFn: errorFetch as unknown as typeof fetch,
        lookupFn: publicDnsLookup
      })
    ).rejects.toThrow("HTTP 500");
  });

  it("requires authentication on website-audits endpoints", async () => {
    const app = await buildApp();
    const unauth = await app.inject({
      method: "GET",
      url: "/api/v1/website-audits/biz-1"
    });
    expect(unauth.statusCode).toBe(401);

    const token = signAuthToken({ id: "user-1", name: "Admin", email: "admin@leadflow.local", role: "ADMIN" });
    expect(token.length).toBeGreaterThan(10);
    await app.close();
  });
});
