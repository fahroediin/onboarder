import { createHash } from "node:crypto";
import { z } from "zod";
import { ValidationError } from "../../shared/errors.ts";
import { parseUuidOrThrow } from "../onboarding/onboarding.schemas.ts";

export { parseUuidOrThrow };

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const effectiveAtFieldSchema = z
  .union([z.date(), z.string().trim().min(1)])
  .optional()
  .nullable();

const validatedPreviewEffectiveAtSchema = effectiveAtFieldSchema.superRefine(
  (val, ctx) => {
    if (val === undefined || val === null) {
      return;
    }
    try {
      parseEffectiveAt(val, 17, new Date());
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          err instanceof Error ? err.message : "Invalid effectiveAt date",
      });
    }
  },
);

export const previewBatchLineSchema = z.object({
  query: z.string().trim().min(1, "Query must not be empty").max(200),
  effectiveAt: validatedPreviewEffectiveAtSchema,
});

export const previewBatchSchema = z.object({
  lines: z
    .array(previewBatchLineSchema)
    .min(1, "At least one line is required")
    .max(500),
});

export const triggerOffboardBodySchema = z.object({
  effectiveAt: effectiveAtFieldSchema,
});

export const hrisSingleOffboardSchema = z
  .object({
    subjectId: z.string().trim().min(1).optional(),
    externalSubjectKey: z.string().trim().min(1).max(128).optional(),
    companyEmail: z.string().trim().min(1).max(200).optional(),
    fullName: z.string().trim().min(1).max(200).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    effectiveAt: effectiveAtFieldSchema,
  })
  .refine(
    (data) =>
      Boolean(
        data.subjectId ||
          data.externalSubjectKey ||
          data.companyEmail ||
          data.fullName ||
          data.query,
      ),
    {
      message:
        "One of subjectId, externalSubjectKey, companyEmail, fullName, or query is required",
    },
  );

export const batchOffboardItemSchema = z
  .object({
    subjectId: z.string().trim().min(1).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    effectiveAt: effectiveAtFieldSchema,
  })
  .refine((item) => Boolean(item.subjectId || item.query), {
    message: "Each batch item must include query or subjectId",
  });

export const triggerBatchOffboardSchema = z.object({
  items: z
    .array(batchOffboardItemSchema)
    .min(1, "At least one batch item is required")
    .max(500),
});

export type PreviewBatchLineInput = z.infer<typeof previewBatchLineSchema>;
export type BatchOffboardItemInput = z.infer<typeof batchOffboardItemSchema>;
export type HrisSingleOffboardInput = z.infer<typeof hrisSingleOffboardSchema>;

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

function normalizeBatchItem(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return raw;
  const query =
    pickField(raw, "query", "full_name") ??
    pickField(raw, "fullName", "external_subject_key") ??
    pickField(raw, "externalSubjectKey", "company_email") ??
    raw["companyEmail"];
  return {
    subjectId: pickField(raw, "subjectId", "subject_id"),
    query,
    effectiveAt: pickField(raw, "effectiveAt", "effective_at"),
  };
}

/**
 * Normalizes single offboard HTTP payloads supporting camelCase and snake_case `effective_at`.
 */
export function normalizeSingleOffboardInput(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return raw;
  return {
    effectiveAt: pickField(raw, "effectiveAt", "effective_at"),
  };
}

/**
 * Normalizes HRIS single offboard webhook payloads with snake_case aliases.
 */
export function normalizeHrisSingleOffboardInput(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return raw;
  return {
    subjectId: pickField(raw, "subjectId", "subject_id"),
    externalSubjectKey: pickField(
      raw,
      "externalSubjectKey",
      "external_subject_key",
    ),
    companyEmail: pickField(raw, "companyEmail", "company_email"),
    fullName: pickField(raw, "fullName", "full_name"),
    query: raw["query"],
    effectiveAt: pickField(raw, "effectiveAt", "effective_at"),
  };
}

/**
 * Normalizes batch offboard payloads accepting `items` or `lines` and snake_case fields.
 */
export function normalizeBatchOffboardInput(raw: unknown): unknown {
  if (Array.isArray(raw)) {
    return { items: raw.map(normalizeBatchItem) };
  }
  if (!isPlainRecord(raw)) return raw;
  const rawItems = raw["items"] ?? raw["lines"];
  return {
    items: Array.isArray(rawItems)
      ? rawItems.map(normalizeBatchItem)
      : rawItems,
  };
}

/**
 * Normalizes preview batch payloads accepting `{ lines }` or `{ items }` or raw arrays.
 */
export function normalizePreviewBatchInput(raw: unknown): unknown {
  if (Array.isArray(raw)) {
    return { lines: raw.map(normalizeBatchItem) };
  }
  if (!isPlainRecord(raw)) return raw;
  const rawLines = raw["lines"] ?? raw["items"];
  return {
    lines: Array.isArray(rawLines)
      ? rawLines.map(normalizeBatchItem)
      : rawLines,
  };
}

/**
 * Parses `effectiveAt` from Date, ISO timestamp, or `YYYY-MM-DD` (defaulting to configured WIB hour).
 */
export function parseEffectiveAt(
  raw: Date | string | null | undefined,
  defaultHourWib: number,
  fallbackNow: Date,
): Date {
  if (raw === undefined || raw === null) {
    return fallbackNow;
  }
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new ValidationError("effectiveAt must be a valid date");
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (DATE_ONLY_PATTERN.test(trimmed)) {
    const parts = trimmed.split("-").map((n) => Number.parseInt(n, 10));
    const year = parts[0] ?? 0;
    const month = parts[1] ?? 0;
    const day = parts[2] ?? 0;
    const checkDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    if (
      Number.isNaN(checkDate.getTime()) ||
      checkDate.getUTCFullYear() !== year ||
      checkDate.getUTCMonth() !== month - 1 ||
      checkDate.getUTCDate() !== day
    ) {
      throw new ValidationError("effectiveAt must be a valid YYYY-MM-DD date");
    }
    const utcMs = Date.UTC(year, month - 1, day, defaultHourWib - 7, 0, 0, 0);
    return new Date(utcMs);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("effectiveAt must be a valid ISO-8601 timestamp");
  }
  return parsed;
}

/**
 * Computes a deterministic SHA-256 request hash for single offboarding idempotency.
 */
export function computeSingleOffboardHash(
  target: string,
  effectiveAt: Date | null,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        target,
        effectiveAt: effectiveAt ? effectiveAt.toISOString() : null,
      }),
    )
    .digest("hex");
}

/**
 * Computes a deterministic SHA-256 request hash for batch offboarding idempotency.
 */
export function computeBatchOffboardHash(
  items: ReadonlyArray<{
    subjectId?: string;
    query?: string;
    effectiveAt: Date | null;
  }>,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        items.map((i) => ({
          subjectId: i.subjectId ?? null,
          query: i.query ?? null,
          effectiveAt: i.effectiveAt ? i.effectiveAt.toISOString() : null,
        })),
      ),
    )
    .digest("hex");
}
