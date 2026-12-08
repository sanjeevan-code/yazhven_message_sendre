import { Redis } from "ioredis";
import { env } from "../config/env.js";

let lastRedisErrorLog = 0;

export const redisConnection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  lazyConnect: true,
  retryStrategy(times) {
    return Math.min(times * 1000, 10000);
  }
});

redisConnection.on("error", (err: Error) => {
  const now = Date.now();
  if (now - lastRedisErrorLog > 15000) {
    lastRedisErrorLog = now;
    console.warn(`[Redis] Unavailable (${err.message || "connection refused"}). Retrying in background...`);
  }
});
