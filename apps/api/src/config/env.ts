import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z
    .string()
    .default("postgresql://leadflow:leadflow_password@localhost:5432/leadflow?schema=public"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  NOMINATIM_BASE_URL: z.string().url().default("https://nominatim.openstreetmap.org"),
  OVERPASS_BASE_URL: z.string().url().default("https://overpass-api.de/api/interpreter"),
  OSM_USER_AGENT: z
    .string()
    .default("LeadFlow/0.1.0 (Yazhven Technologies; internal lead discovery)"),
  INTERNAL_API_KEY: z.string().optional(),
  LLM_PROVIDER: z.enum(["local", "huggingface", "gemini", "openai"]).default("local"),
  LOCAL_LLM_BASE_URL: z.string().url().default("http://localhost:8080/v1"),
  LOCAL_LLM_MODEL: z.string().default("qwen2.5-3b-instruct-q4_k_m.gguf"),
  LOCAL_LLM_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  LOCAL_LLM_CONTEXT_LENGTH: z.coerce.number().int().min(512).max(16384).default(2048),
  LOCAL_LLM_MAX_CONCURRENT: z.coerce.number().int().min(1).max(4).default(1),
  LOCAL_LLM_TIMEOUT_MS: z.coerce.number().int().min(5000).max(180000).default(60000),
  HF_TOKEN: z.string().optional(),
  HF_MODEL: z.string().default("meta-llama/Llama-3.1-8B-Instruct"),
  HF_BASE_URL: z.string().url().default("https://router.huggingface.co/v1"),
  HF_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  HF_MAX_TOKENS: z.coerce.number().int().min(100).max(4096).default(800),
  HF_TIMEOUT_MS: z.coerce.number().int().min(2000).max(120000).default(30000),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-2.0-flash"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
  OPENAI_BASE_URL: z.string().optional(),
  WHATSAPP_MOCK_MODE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  EXPERIMENTAL_WA_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  EXPERIMENTAL_WA_QUEUE_DELAY_MS: z.coerce.number().int().min(500).max(30000).default(3000),
  GOOGLE_PLACES_API_KEY: z.string().optional(),
  DAILY_PLACES_LIMIT: z.coerce.number().int().min(0).default(50),
  ENCRYPTION_KEY: z.string().default("leadflow-dev-encryption-key-32-chars-min"),
  UPLOAD_DIR: z.string().default("apps/api/uploads"),
  ADMIN_ACTION_TOKEN: z.string().optional(),
  AUTH_SECRET: z.string().default("leadflow-dev-auth-secret-change-in-production"),
  ADMIN_EMAIL: z.string().email().default("admin@leadflow.local"),
  ADMIN_PASSWORD: z.string().default("LeadFlowAdmin!2026"),
  USER_EMAIL: z.string().email().default("user@leadflow.local"),
  USER_PASSWORD: z.string().default("LeadFlowUser!2026"),
  CROSS_CAMPAIGN_COOLDOWN_DAYS: z.coerce.number().int().min(1).max(365).default(30)
}).superRefine((data, ctx) => {
  if (data.NODE_ENV !== "production") return;

  const devEncryptionKey = "leadflow-dev-encryption-key-32-chars-min";
  const devAuthSecret = "leadflow-dev-auth-secret-change-in-production";
  const devAdminPw = "LeadFlowAdmin!2026";
  const devUserPw = "LeadFlowUser!2026";

  if (!data.ENCRYPTION_KEY || data.ENCRYPTION_KEY === devEncryptionKey || data.ENCRYPTION_KEY.length < 32) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ENCRYPTION_KEY"],
      message: "ENCRYPTION_KEY must be at least 32 characters and not the dev default in production"
    });
  }
  if (!data.AUTH_SECRET || data.AUTH_SECRET === devAuthSecret || data.AUTH_SECRET.length < 32) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["AUTH_SECRET"],
      message: "AUTH_SECRET must be at least 32 characters and not the dev default in production"
    });
  }
  if (!data.ADMIN_PASSWORD || data.ADMIN_PASSWORD === devAdminPw || data.ADMIN_PASSWORD.length < 12) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ADMIN_PASSWORD"],
      message: "ADMIN_PASSWORD must be at least 12 characters and not the dev default in production"
    });
  }
  if (!data.USER_PASSWORD || data.USER_PASSWORD === devUserPw || data.USER_PASSWORD.length < 12) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["USER_PASSWORD"],
      message: "USER_PASSWORD must be at least 12 characters and not the dev default in production"
    });
  }
  if (data.WHATSAPP_MOCK_MODE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["WHATSAPP_MOCK_MODE"],
      message: "WHATSAPP_MOCK_MODE cannot be true in production"
    });
  }
});

export function validateEnv(rawEnv: Record<string, string | undefined>) {
  const normalizedEnv = {
    ...rawEnv,
    WHATSAPP_MOCK_MODE:
      rawEnv.WHATSAPP_MOCK_MODE ?? (rawEnv.NODE_ENV === "production" ? "false" : "true")
  };
  return EnvSchema.safeParse(normalizedEnv);
}

const parsed = validateEnv(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
