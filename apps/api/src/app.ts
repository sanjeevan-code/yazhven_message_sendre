import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { env } from "./config/env.js";
import { errorHandler } from "./lib/error-handler.js";
import { healthRoutes } from "./routes/health.routes.js";
import { discoveryRoutes } from "./routes/discovery.routes.js";
import { businessesRoutes } from "./routes/businesses.routes.js";
import { categoriesRoutes } from "./routes/categories.routes.js";
import { searchHistoryRoutes } from "./routes/search-history.routes.js";
import { templatesRoutes } from "./routes/templates.routes.js";
import { campaignsRoutes } from "./routes/campaigns.routes.js";
import { aiRoutes } from "./routes/ai.routes.js";
import { intelligenceRoutes } from "./routes/intelligence.routes.js";
import { outreachDraftsRoutes } from "./routes/outreach-drafts.routes.js";
import { mediaRoutes } from "./routes/media.routes.js";
import { whatsappRoutes } from "./routes/whatsapp.routes.js";
import { selfHostedWhatsappRoutes } from "./routes/self-hosted-whatsapp.routes.js";
import { consentRoutes } from "./routes/consent.routes.js";
import { adminDataRoutes } from "./routes/admin-data.routes.js";
import { authRoutes } from "./routes/auth.routes.js";
import { dashboardRoutes } from "./routes/dashboard.routes.js";
import { websiteAuditsRoutes } from "./routes/website-audits.routes.js";
import { enrichmentRoutes } from "./routes/enrichment.routes.js";
import { createRateLimiter } from "./lib/rate-limit.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === "development" ? "info" : "warn",
      redact: ["req.headers.authorization", "req.headers['x-admin-token']"]
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    const reqId = String(request.headers["x-request-id"] ?? crypto.randomUUID());
    reply.header("X-Request-Id", reqId);
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(",").map((o) => o.trim()),
    credentials: true
  });

  await app.register(multipart, {
    limits: { fileSize: 16 * 1024 * 1024, files: 10 }
  });

  const uploadPath = path.resolve(process.cwd(), env.UPLOAD_DIR);
  fs.mkdirSync(uploadPath, { recursive: true });
  await app.register(fastifyStatic, {
    root: uploadPath,
    prefix: "/uploads/",
    decorateReply: false,
    setHeaders(res) {
      res.header("X-Content-Type-Options", "nosniff");
      res.header("Content-Security-Policy", "default-src 'none'; sandbox");
    }
  });

  app.setErrorHandler(errorHandler);

  const apiRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 240,
    keyPrefix: "api-v1"
  });

  await app.register(
    async (v1) => {
      v1.addHook("preHandler", apiRateLimit);
      await v1.register(authRoutes);
      await v1.register(healthRoutes);
      await v1.register(discoveryRoutes);
      await v1.register(businessesRoutes);
      await v1.register(categoriesRoutes);
      await v1.register(searchHistoryRoutes);
      await v1.register(templatesRoutes);
      await v1.register(campaignsRoutes);
      await v1.register(aiRoutes);
      await v1.register(intelligenceRoutes);
      await v1.register(outreachDraftsRoutes);
      await v1.register(mediaRoutes);
      await v1.register(whatsappRoutes);
      await v1.register(selfHostedWhatsappRoutes);
      await v1.register(consentRoutes);
      await v1.register(adminDataRoutes);
      await v1.register(dashboardRoutes);
      await v1.register(websiteAuditsRoutes);
      await v1.register(enrichmentRoutes);
    },
    { prefix: "/api/v1" }
  );

  return app;
}
