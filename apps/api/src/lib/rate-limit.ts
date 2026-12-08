import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "./error-handler.js";

interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const now = Date.now();
    const key = `${options.keyPrefix ?? "global"}:${request.ip || "local"}`;
    const current = buckets.get(key);

    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      return;
    }

    current.count += 1;
    if (current.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      reply.header("Retry-After", String(retryAfterSec));
      throw new AppError("Too many requests. Please slow down.", 429, "RATE_LIMIT_EXCEEDED");
    }
  };
}
