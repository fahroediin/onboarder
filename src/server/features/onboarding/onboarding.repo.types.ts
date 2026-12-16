import { z } from "zod";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
  idempotencyKeys,
} from "../../db/schema.ts";
import { ConflictError } from "../../shared/errors.ts";
import {
  EXECUTION_MODES,
  LEDGER_STATUSES,
  PROVIDER_CODES,
  SUBJECT_STATUSES,
  type ActorContext,
  type LedgerStatus,
  type SubjectStatus,
} from "../../shared/types.ts";
import type {
  NormalizedTriggerInput,
  ParsedListSubjectsFilters,
  PlannedLedgerEntry,
  SubjectProfilePatch,
} from "./onboarding.schemas.ts";

export type AccessSubjectRecord = typeof accessSubjects.$inferSelect;
export type AccessLedgerEntryRecord = typeof accessLedgerEntries.$inferSelect;
export type IdempotencyKeyRecord = typeof idempotencyKeys.$inferSelect;
export type AuditLogRecord = typeof auditLogs.$inferSelect;

export interface TriggerEpisodeInput {
  organizationId: string;
  actor: ActorContext;
  normalized: NormalizedTriggerInput;
  initialSubjectStatus: SubjectStatus;
  plannedEntries: PlannedLedgerEntry[];
  idempotency?: {
    endpoint: string;
    key: string;
    requestHash: string;
  };
}

export interface TriggerEpisodeResult {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  replayed: boolean;
  statusCode: number;
}

export interface AdvanceStageTwoInput {
  organizationId: string;
  subjectId: string;
  companyEmail: string;
  actor: ActorContext;
}

export interface AdvanceStageTwoResult {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  advanced: boolean;
}

export interface SubjectDetail {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  auditLogs: AuditLogRecord[];
}

export interface RetryLedgerEntryResult {
  entry: AccessLedgerEntryRecord;
  subject: AccessSubjectRecord;
}

export interface OnboardingRepo {
  createEpisodeAtomic(
    input: TriggerEpisodeInput,
  ): Promise<TriggerEpisodeResult>;
  transitionToStageTwoAtomic(
    input: AdvanceStageTwoInput,
  ): Promise<AdvanceStageTwoResult>;
  listSubjects(
    organizationId: string,
    filters: ParsedListSubjectsFilters,
  ): Promise<AccessSubjectRecord[]>;
  getSubjectDetail(
    organizationId: string,
    subjectId: string,
  ): Promise<SubjectDetail | null>;
  retryLedgerEntryAtomic(input: {
    organizationId: string;
    entryId: string;
    actor: ActorContext;
    resolveNextStatus: (current: LedgerStatus) => LedgerStatus;
  }): Promise<RetryLedgerEntryResult | null>;
  updateSubjectProfileAtomic(
    organizationId: string,
    subjectId: string,
    patch: SubjectProfilePatch,
    actor: ActorContext,
  ): Promise<AccessSubjectRecord>;
}

export const storedSubjectSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  externalSubjectKey: z.string().nullable(),
  fullName: z.string(),
  personalEmail: z.string().nullable(),
  companyEmail: z.string().nullable(),
  googleAccountEmail: z.string().nullable(),
  githubUsername: z.string().nullable(),
  division: z.string(),
  roleCode: z.string(),
  status: z.enum(SUBJECT_STATUSES),
  offboardEffectiveAt: z.coerce.date().nullable(),
  offboardJobId: z.string().nullable(),
  slaReminderSentAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const storedLedgerEntrySchema = z.object({
  id: z.string(),
  subjectId: z.string(),
  organizationId: z.string(),
  provider: z.enum(PROVIDER_CODES),
  executionMode: z.enum(EXECUTION_MODES),
  stage: z.number().int(),
  targetResource: z.string(),
  externalIdentifier: z.string().nullable(),
  status: z.enum(LEDGER_STATUSES),
  evidenceNote: z.string().nullable(),
  lastError: z.string().nullable(),
  provisionedAt: z.coerce.date().nullable(),
  revokedAt: z.coerce.date().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

const storedIdempotencyBodySchema = z.object({
  subject: storedSubjectSchema,
  ledgerEntries: z.array(storedLedgerEntrySchema),
});

/**
 * Hydrates a stored idempotency response after checking payload hash consistency.
 */
export function replayFromIdempotencyRecord(
  existing: IdempotencyKeyRecord,
  requestHash: string,
): TriggerEpisodeResult {
  if (existing.requestHash !== null && existing.requestHash !== requestHash) {
    throw new ConflictError(
      "Idempotency-Key was already used with a different request payload",
    );
  }
  const parsed = storedIdempotencyBodySchema.parse(existing.responseBody);
  return {
    subject: parsed.subject,
    ledgerEntries: parsed.ledgerEntries,
    replayed: true,
    statusCode: existing.responseStatus,
  };
}

function readStringField(obj: object, key: string): string | undefined {
  if (!(key in obj)) return undefined;
  const value = Reflect.get(obj, key);
  return typeof value === "string" ? value : undefined;
}

function readCauseObject(obj: object): object | null {
  if (!("cause" in obj)) return null;
  const cause = Reflect.get(obj, "cause");
  return typeof cause === "object" && cause !== null ? cause : null;
}

/**
 * Extracts PostgreSQL error code and constraint name from Drizzle-wrapped database errors.
 */
export function extractPgErrorInfo(
  err: unknown,
): { code?: string; constraint?: string } | null {
  if (typeof err !== "object" || err === null) {
    return null;
  }
  const code = readStringField(err, "code");
  const constraint = readStringField(err, "constraint");
  if (!code) {
    const cause = readCauseObject(err);
    if (cause) return extractPgErrorInfo(cause);
  }
  return { code, constraint };
}
