import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/error-handler.js";
import {
  requireAuth,
  safeCompareSecret,
  signAuthToken,
  type AuthUser
} from "../services/auth.service.js";
import { createRateLimiter } from "../lib/rate-limit.js";

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1)
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const loginRateLimit = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: "auth-login"
  });

  app.post("/auth/login", { preHandler: [loginRateLimit] }, async (request, reply) => {
    const body = LoginSchema.parse(request.body);
    const email = body.email.toLowerCase();

    let authenticatedUser: AuthUser | null = null;
    if (
      email === env.ADMIN_EMAIL.toLowerCase() &&
      safeCompareSecret(body.password, env.ADMIN_PASSWORD)
    ) {
      authenticatedUser = {
        id: "user-admin",
        email: env.ADMIN_EMAIL,
        name: "LeadFlow Admin",
        role: "ADMIN"
      };
    } else if (
      email === env.USER_EMAIL.toLowerCase() &&
      safeCompareSecret(body.password, env.USER_PASSWORD)
    ) {
      authenticatedUser = {
        id: "user-standard",
        email: env.USER_EMAIL,
        name: "LeadFlow Operator",
        role: "USER"
      };
    }

    if (!authenticatedUser) {
      throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
    }

    const token = signAuthToken(authenticatedUser);
    return reply.status(200).send({
      token,
      user: authenticatedUser
    });
  });

  app.get("/auth/me", { preHandler: [requireAuth] }, async (request, reply) => {
    return reply.status(200).send({ user: request.authUser });
  });
}
