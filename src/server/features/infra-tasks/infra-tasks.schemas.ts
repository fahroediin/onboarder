import { z } from "zod";
import { ValidationError } from "../../shared/errors.ts";

export const TASK_KINDS = ["PROVISION", "REVOCATION"] as const;

export type InfraTaskKind = (typeof TASK_KINDS)[number];

const taskKindSchema = z.enum(TASK_KINDS);

const optionalTrimmedString = (maxLen: number) =>
  z.string()
    .trim()
    .max(maxLen)
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

export const completeProvisionSchema = z.object({
  companyEmail: optionalTrimmedString(320),
  externalIdentifier: optionalTrimmedString(255),
  evidenceNote: optionalTrimmedString(2000),
});

export type CompleteProvisionInput = z.infer<typeof completeProvisionSchema>;

export const completeRevocationSchema = z.object({
  evidenceNote: optionalTrimmedString(2000),
});

export type CompleteRevocationInput = z.infer<typeof completeRevocationSchema>;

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
 * Parses an optional `kind` query parameter, treating blank strings as omitted.
 */
export function parseTaskKind(rawKind: unknown): InfraTaskKind | undefined {
  if (rawKind === undefined || rawKind === null) {
    return undefined;
  }
  if (typeof rawKind === "string" && rawKind.trim() === "") {
    return undefined;
  }
  const parsed = taskKindSchema.safeParse(rawKind);
  if (!parsed.success) {
    throw new ValidationError(
      "Invalid task kind; expected PROVISION or REVOCATION",
      parsed.error.flatten(),
    );
  }
  return parsed.data;
}

/**
 * Normalizes and validates payload for completing a manual provision task.
 */
export function parseCompleteProvisionInput(
  raw: unknown,
): CompleteProvisionInput {
  const normalized = isPlainRecord(raw)
    ? {
        companyEmail: pickField(raw, "companyEmail", "company_email"),
        externalIdentifier: pickField(
          raw,
          "externalIdentifier",
          "external_identifier",
        ),
        evidenceNote: pickField(raw, "evidenceNote", "evidence_note"),
      }
    : raw;

  const parsed = completeProvisionSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new ValidationError(
      "Invalid provision completion payload",
      parsed.error.flatten(),
    );
  }
  return parsed.data;
}

/**
 * Normalizes and validates payload for confirming a manual revocation task.
 */
export function parseCompleteRevocationInput(
  raw: unknown,
): CompleteRevocationInput {
  const normalized = isPlainRecord(raw)
    ? {
        evidenceNote: pickField(raw, "evidenceNote", "evidence_note"),
      }
    : raw;

  const parsed = completeRevocationSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new ValidationError(
      "Invalid revocation completion payload",
      parsed.error.flatten(),
    );
  }
  return parsed.data;
}
