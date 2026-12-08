import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("P4 – Production Readiness, Monitoring & Correlation IDs", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. attaches X-Request-Id correlation header on API responses", async () => {
    vi.spyOn(prisma, "$queryRaw").mockResolvedValue([1] as never);
    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/health",
      headers: { "x-request-id": "corr-test-123" }
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-request-id"]).toBe("corr-test-123");
    await app.close();
  });

  it("2. protects /api/v1/health/system with ADMIN role and returns monitoring metrics", async () => {
    const app = await buildApp();

    const unauth = await app.inject({ method: "GET", url: "/api/v1/health/system" });
    expect(unauth.statusCode).toBe(401);

    const userForbidden = await app.inject({
      method: "GET",
      url: "/api/v1/health/system",
      headers: createTestAuthHeader("USER")
    });
    expect(userForbidden.statusCode).toBe(403);

    vi.spyOn(prisma, "$queryRaw").mockResolvedValue([1] as never);
    vi.spyOn(prisma.discoveryJob, "count").mockResolvedValue(0);
    vi.spyOn(prisma.campaignLead, "count").mockResolvedValue(0);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "groupBy").mockResolvedValue([
      { status: "CONNECTED", _count: { id: 1 } } as never
    ]);

    const adminRes = await app.inject({
      method: "GET",
      url: "/api/v1/health/system",
      headers: createTestAuthHeader("ADMIN")
    });
    expect(adminRes.statusCode).toBe(200);
    const body = JSON.parse(adminRes.body);
    expect(["healthy", "warning", "critical"]).toContain(body.overallStatus);
    expect(body.dependencies.database).toBe("connected");
    expect(Array.isArray(body.queues)).toBe(true);
    expect(body.whatsappAccounts[0].status).toBe("CONNECTED");
    await app.close();
  });
});
