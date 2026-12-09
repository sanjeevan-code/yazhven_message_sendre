import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildApp } from "../app.js";

describe("Self-hosted WhatsApp auth & 401 handling", () => {
  it("returns 401 for unauthenticated GET /api/v1/self-hosted-whatsapp/accounts", async () => {
    const app = await buildApp();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/self-hosted-whatsapp/accounts"
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("clears auth session and stops polling on 401 in web client", () => {
    const webRoot = path.resolve(process.cwd(), "../web/src");
    const apiTs = fs.readFileSync(path.join(webRoot, "lib/api.ts"), "utf8");
    const appLayoutTsx = fs.readFileSync(
      path.join(webRoot, "components/layout/AppLayout.tsx"),
      "utf8"
    );

    expect(apiTs).toContain("clearAuthSession()");
    expect(apiTs).toContain('new CustomEvent("leadflow:auth-required")');

    expect(appLayoutTsx).toContain("if (!authUser)");
    expect(appLayoutTsx).toContain("if (status === 401)");
    expect(appLayoutTsx).toContain("shouldContinue = false");
    expect(appLayoutTsx).toContain("setShowLoginModal(true)");
  });
});
