import { describe, it, expect } from "vitest";
import { validateEnv } from "../config/env.js";

describe("Production Environment Secret Validation", () => {
  it("rejects dev defaults and short secrets when NODE_ENV=production", () => {
    const res = validateEnv({
      NODE_ENV: "production",
      ENCRYPTION_KEY: "short",
      AUTH_SECRET: "leadflow-dev-auth-secret-change-in-production",
      ADMIN_PASSWORD: "LeadFlowAdmin!2026",
      USER_PASSWORD: "short"
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      const fields = res.error.flatten().fieldErrors;
      expect(fields.ENCRYPTION_KEY).toBeDefined();
      expect(fields.AUTH_SECRET).toBeDefined();
      expect(fields.ADMIN_PASSWORD).toBeDefined();
      expect(fields.USER_PASSWORD).toBeDefined();
    }
  });

  it("accepts strong non-default secrets when NODE_ENV=production", () => {
    const res = validateEnv({
      NODE_ENV: "production",
      ENCRYPTION_KEY: "prod-encryption-key-with-more-than-32-chars!!",
      AUTH_SECRET: "prod-auth-secret-with-more-than-32-chars!!",
      ADMIN_PASSWORD: "StrongAdminPassword!2026",
      USER_PASSWORD: "StrongUserPassword!2026"
    });
    expect(res.success).toBe(true);
  });
});
