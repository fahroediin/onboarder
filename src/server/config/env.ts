import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      "ENCRYPTION_KEY must be a 64-character hex string",
    ),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters"),
  COMPANY_EMAIL_DOMAIN: z.string().min(1).default("example.com"),
  OFFBOARDING_SLA_HOURS: z.coerce.number().int().positive().default(24),
  OFFBOARDING_DEFAULT_HOUR_WIB: z.coerce
    .number()
    .int()
    .min(0)
    .max(23)
    .default(17),
});

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Validates and parses application environment variables using Zod.
 */
export function loadEnv(
  raw: Record<string, string | undefined> = process.env,
): AppEnv {
  return envSchema.parse(raw);
}
