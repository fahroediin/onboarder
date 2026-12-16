import { createHash } from "node:crypto";
import { z } from "zod";
import { ValidationError } from "../../shared/errors.ts";
import { SUBJECT_STATUSES } from "../../shared/types.ts";

export * from "./onboarding.expansion.ts";

export const uuidSchema = z.string().uuid("Identifier must be a valid UUID");

const nullableTrimmedString = (maxLen: number) =>
  z.string()
    .trim()
    .max(maxLen)
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

const nullableEmailSchema = (label: string) =>
  z.union([
    z.string().trim().email(`${label} must be a valid email`),
    z.literal(""),
    z.null(),
  ])
    .optional()
    .transform((val) => (val && val.length > 0 ? val.toLowerCase() : null));

export const triggerOnboardingSchema = z.object({
  externalSubjectKey: nullableTrimmedString(128),
  fullName: z.string().trim().min(1, "Full name is required").max(200),
  personalEmail: nullableEmailSchema("personalEmail"),
  companyEmail: nullableEmailSchema("companyEmail"),
  googleAccountEmail: nullableEmailSchema("googleAccountEmail"),
  githubUsername: nullableTrimmedString(100),
  division: z
    .string()
    .trim()
    .min(1, "Division is required")
    .max(64)
    .transform((val) => val.toUpperCase()),
  roleCode: z
    .string()
    .trim()
    .min(1, "Role code is required")
    .max(64)
    .transform((val) => val.toUpperCase()),
});

export type NormalizedTriggerInput = z.infer<typeof triggerOnboardingSchema>;

const patchNullableTrimmedString = (maxLen: number) =>
  z.string()
    .trim()
    .max(maxLen)
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null))
    .optional();

const patchNullableEmailSchema = (label: string) =>
  z.union([
    z.string().trim().email(`${label} must be a valid email`),
    z.literal(""),
    z.null(),
  ])
    .transform((val) => (val && val.length > 0 ? val.toLowerCase() : null))
    .optional();

export const updateSubjectProfileSchema = z.object({
  googleAccountEmail: patchNullableEmailSchema("googleAccountEmail"),
  githubUsername: patchNullableTrimmedString(100),
  personalEmail: patchNullableEmailSchema("personalEmail"),
});

export type SubjectProfilePatch = z.infer<typeof updateSubjectProfileSchema>;

export const advanceStageTwoSchema = z.object({
  companyEmail: z
    .string()
    .trim()
    .email("companyEmail must be a valid email")
    .transform((val) => val.toLowerCase()),
});

export const listSubjectsFiltersSchema = z.object({
  status: z.enum(SUBJECT_STATUSES).optional(),
  division: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .transform((val) => val.toUpperCase())
    .optional(),
  search: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListSubjectsFilters = z.input<typeof listSubjectsFiltersSchema>;
export type ParsedListSubjectsFilters = z.infer<
  typeof listSubjectsFiltersSchema
>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickField(
  record: Record<string, unknown>,
  camelKey: string,
  snakeKey: string,
): unknown {
  return record[camelKey] !== undefined ? record[camelKey] : record[snakeKey];
}

/**
 * Normalizes snake_case HRIS aliases into camelCase onboarding trigger fields.
 */
export function normalizeTriggerRawInput(raw: unknown): unknown {
  if (!isPlainRecord(raw)) {
    return raw;
  }
  return {
    externalSubjectKey: pickField(
      raw,
      "externalSubjectKey",
      "external_subject_key",
    ),
    fullName: pickField(raw, "fullName", "full_name"),
    personalEmail: pickField(raw, "personalEmail", "personal_email"),
    companyEmail: pickField(raw, "companyEmail", "company_email"),
    googleAccountEmail: pickField(
      raw,
      "googleAccountEmail",
      "google_account_email",
    ),
    githubUsername: pickField(raw, "githubUsername", "github_username"),
    division: raw["division"],
    roleCode: pickField(raw, "roleCode", "role_code"),
  };
}

/**
 * Normalizes snake_case or camelCase `companyEmail` input for Stage 2 advancement.
 */
export function normalizeAdvanceRawInput(raw: unknown): unknown {
  if (!isPlainRecord(raw)) {
    return raw;
  }
  return {
    companyEmail: pickField(raw, "companyEmail", "company_email"),
  };
}

/**
 * Validates and parses a UUID identifier, throwing `ValidationError` on failure.
 */
export function parseUuidOrThrow(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new ValidationError(`Invalid ${label}`, parsed.error.flatten());
  }
  return parsed.data;
}

/**
 * Validates that a company email matches the configured organization domain (case-insensitive).
 */
export function validateCompanyEmail(
  rawEmail: string,
  companyEmailDomain: string,
): string {
  const parsed = z
    .string()
    .trim()
    .email("companyEmail must be a valid email address")
    .safeParse(rawEmail);
  if (!parsed.success) {
    throw new ValidationError(
      "companyEmail must be a valid email address",
      parsed.error.flatten(),
    );
  }
  const normalizedEmail = parsed.data.toLowerCase();
  const cleanDomain = companyEmailDomain.trim().toLowerCase().replace(/^@/, "");
  const atIndex = normalizedEmail.indexOf("@");
  const emailDomain = atIndex >= 0 ? normalizedEmail.slice(atIndex + 1) : "";
  if (!cleanDomain || emailDomain !== cleanDomain) {
    throw new ValidationError(
      `companyEmail must belong to domain @${cleanDomain}`,
    );
  }
  return normalizedEmail;
}

/**
 * Computes a deterministic SHA-256 request hash for idempotency payload verification.
 */
export function computeTriggerRequestHash(
  input: NormalizedTriggerInput,
): string {
  const canonical = JSON.stringify({
    externalSubjectKey: input.externalSubjectKey,
    fullName: input.fullName,
    personalEmail: input.personalEmail,
    companyEmail: input.companyEmail,
    googleAccountEmail: input.googleAccountEmail,
    githubUsername: input.githubUsername,
    division: input.division,
    roleCode: input.roleCode,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
