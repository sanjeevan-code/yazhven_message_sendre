import { describe, it, expect, beforeEach, vi } from "vitest";
import { buildApp } from "../app.js";
import { env } from "../config/env.js";
import { LocalMediaStorage } from "../services/storage/local-storage.service.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("P0 Critical Security – Auth, RBAC, Rate Limit, Media Upload", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. authenticates ADMIN and USER via /auth/login and rejects invalid credentials", async () => {
    const app = await buildApp();

    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: env.ADMIN_EMAIL, password: "wrong-password" }
    });
    expect(bad.statusCode).toBe(401);

    const adminLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD }
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminBody = JSON.parse(adminLogin.body);
    expect(adminBody.user.role).toBe("ADMIN");
    expect(typeof adminBody.token).toBe("string");

    const userLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: env.USER_EMAIL, password: env.USER_PASSWORD }
    });
    expect(userLogin.statusCode).toBe(200);
    expect(JSON.parse(userLogin.body).user.role).toBe("USER");

    await app.close();
  });

  it("2. blocks unauthenticated access and enforces ADMIN role for destructive actions", async () => {
    const app = await buildApp();

    const unauthConsent = await app.inject({ method: "GET", url: "/api/v1/consent/summary" });
    expect(unauthConsent.statusCode).toBe(401);

    const unauthWa = await app.inject({
      method: "GET",
      url: "/api/v1/self-hosted-whatsapp/accounts"
    });
    expect(unauthWa.statusCode).toBe(401);

    const unauthCampaigns = await app.inject({ method: "GET", url: "/api/v1/campaigns" });
    expect(unauthCampaigns.statusCode).toBe(401);

    // Spoofed x-admin-role header without Bearer token must be rejected
    const spoofedAdmin = await app.inject({
      method: "POST",
      url: "/api/v1/admin/delete-all-data",
      headers: { "x-admin-role": "ADMIN" },
      payload: { confirmationText: "DELETE ALL DATA", createBackup: false }
    });
    expect(spoofedAdmin.statusCode).toBe(401);

    // Standard USER role cannot access admin deletion
    const userDelete = await app.inject({
      method: "POST",
      url: "/api/v1/admin/delete-all-data",
      headers: createTestAuthHeader("USER"),
      payload: { confirmationText: "DELETE ALL DATA", createBackup: false }
    });
    expect(userDelete.statusCode).toBe(403);

    await app.close();
  });

  it("3. enforces login rate limiting (429 RATE_LIMIT_EXCEEDED)", async () => {
    const app = await buildApp();
    let got429 = false;
    for (let i = 0; i < 25; i += 1) {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: env.ADMIN_EMAIL, password: "wrong" }
      });
      if (res.statusCode === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
    await app.close();
  });

  it("4. rejects unsupported MIME types, mismatched extensions, and spoofed magic bytes on media upload", async () => {
    const storage = new LocalMediaStorage("apps/api/uploads-test");

    await expect(
      storage.saveFile({
        buffer: Buffer.from("<html><script>alert(1)</script></html>"),
        originalFileName: "evil.html",
        mimeType: "text/html"
      })
    ).rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE" });

    await expect(
      storage.saveFile({
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        originalFileName: "evil.html",
        mimeType: "image/png"
      })
    ).rejects.toMatchObject({ code: "INVALID_FILE_EXTENSION" });

    await expect(
      storage.saveFile({
        buffer: Buffer.from("<script>alert(1)</script>"),
        originalFileName: "fake.png",
        mimeType: "image/png"
      })
    ).rejects.toMatchObject({ code: "INVALID_FILE_CONTENT" });
  });
});
