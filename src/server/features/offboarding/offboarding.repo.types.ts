import { z } from "zod";
import { ConflictError } from "../../shared/errors.ts";
import type { ActorContext, SubjectStatus } from "../../shared/types.ts";
import {
  storedLedgerEntrySchema,
  storedSubjectSchema,
  type AccessLedgerEntryRecord,
  type AccessSubjectRecord,
  type AuditLogRecord,
  type IdempotencyKeyRecord,
} from "../onboarding/onboarding.repo.types.ts";

export type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  AuditLogRecord,
  IdempotencyKeyRecord,
};

export type BatchMatchStatus =
  | "MATCHED"
  | "AMBIGUOUS"
  | "NOT_FOUND"
  | "ALREADY_OFFBOARDING";

export interface BatchMatchCandidate {
  id: string;
  fullName: string;
  companyEmail: string | null;
  externalSubjectKey: string | null;
  division: string;
  roleCode: string;
  status: SubjectStatus;
}

export interface BatchMatchItem {
  index: number;
  query: string;
  effectiveAt: string | null;
  matchStatus: BatchMatchStatus;
  matchedSubject: BatchMatchCandidate | null;
  candidates: BatchMatchCandidate[];
}

export interface BatchMatchPreview {
  items: BatchMatchItem[];
  canProceed: boolean;
  summary: {
    total: number;
    matched: number;
    ambiguous: number;
    notFound: number;
    alreadyOffboarding: number;
    duplicates: number;
  };
}

export interface OffboardIdempotencyInput {
  endpoint: string;
  key: string;
  requestHash: string;
}

export interface TriggerOffboardRepoInput {
  organizationId: string;
  subjectId: string;
  effectiveAt: Date;
  now: Date;
  actor: ActorContext;
  idempotency?: OffboardIdempotencyInput;
}

export interface OffboardSubjectResult {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  mode: "IMMEDIATE" | "SCHEDULED";
  hasAutoRevocations: boolean;
  previousJobId: string | null;
  replayed: boolean;
  statusCode: number;
}

export interface ResolvedBatchPlanItem {
  subjectId?: string;
  query?: string;
  effectiveAt: Date;
}

export interface TriggerBatchOffboardRepoInput {
  organizationId: string;
  items: ResolvedBatchPlanItem[];
  now: Date;
  actor: ActorContext;
  idempotency?: OffboardIdempotencyInput;
}

export interface BatchOffboardResult {
  items: OffboardSubjectResult[];
  replayed: boolean;
  statusCode: number;
}

export interface CancelOffboardResult {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  previousJobId: string | null;
}

export interface OffboardingMonitoringItem {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  slaDueAt: Date | null;
  isSlaOverdue: boolean;
  counts: {
    total: number;
    revoked: number;
    pending: number;
    failed: number;
    scheduled: number;
  };
}

export interface OverdueSlaCandidate {
  subject: AccessSubjectRecord;
  pendingEntries: AccessLedgerEntryRecord[];
  recipients: string[];
  recentReminderLogs: AuditLogRecord[];
}

export interface RecordSlaReminderInput {
  organizationId: string;
  subjectId: string;
  now: Date;
  slaHours: number;
  offboardEffectiveAt: Date;
  pendingProviders: string[];
  recipients: string[];
}

export interface OffboardingRepo {
  findIdempotency(
    organizationId: string,
    endpoint: string,
    key: string,
  ): Promise<IdempotencyKeyRecord | null>;
  listActiveSubjectsForMatching(
    organizationId: string,
  ): Promise<AccessSubjectRecord[]>;
  triggerOffboardAtomic(
    input: TriggerOffboardRepoInput,
  ): Promise<OffboardSubjectResult>;
  triggerBatchOffboardAtomic(
    input: TriggerBatchOffboardRepoInput,
  ): Promise<BatchOffboardResult>;
  cancelScheduledOffboardAtomic(
    organizationId: string,
    subjectId: string,
    actor: ActorContext,
    now: Date,
  ): Promise<CancelOffboardResult>;
  activateScheduledOffboardAtomic(
    organizationId: string,
    subjectId: string,
    now: Date,
  ): Promise<{ executed: boolean; hasAutoRevocations: boolean }>;
  listMonitoring(
    organizationId: string,
    slaHours: number,
    now: Date,
  ): Promise<OffboardingMonitoringItem[]>;
  listOverdueSlaCandidates(
    now: Date,
    slaHours: number,
  ): Promise<OverdueSlaCandidate[]>;
  recordSlaReminderSent(input: RecordSlaReminderInput): Promise<void>;
}

const storedSingleResultSchema = z.object({
  subject: storedSubjectSchema,
  ledgerEntries: z.array(storedLedgerEntrySchema),
});

const storedBatchResultSchema = z.object({
  items: z.array(storedSingleResultSchema),
});

/**
 * Replays a stored single offboarding idempotency response after verifying request hash consistency.
 */
export function replaySingleOffboardIdempotency(
  existing: IdempotencyKeyRecord,
  requestHash: string,
): OffboardSubjectResult {
  if (existing.requestHash !== null && existing.requestHash !== requestHash) {
    throw new ConflictError(
      "Idempotency-Key was already used with a different request payload",
    );
  }
  const parsed = storedSingleResultSchema.parse(existing.responseBody);
  return {
    subject: parsed.subject,
    ledgerEntries: parsed.ledgerEntries,
    mode:
      parsed.subject.status === "OFFBOARDING_SCHEDULED"
        ? "SCHEDULED"
        : "IMMEDIATE",
    hasAutoRevocations: false,
    previousJobId: null,
    replayed: true,
    statusCode: existing.responseStatus,
  };
}

/**
 * Replays a stored batch offboarding idempotency response after verifying request hash consistency.
 */
export function replayBatchOffboardIdempotency(
  existing: IdempotencyKeyRecord,
  requestHash: string,
): BatchOffboardResult {
  if (existing.requestHash !== null && existing.requestHash !== requestHash) {
    throw new ConflictError(
      "Idempotency-Key was already used with a different request payload",
    );
  }
  const parsed = storedBatchResultSchema.parse(existing.responseBody);
  return {
    items: parsed.items.map((item) => ({
      subject: item.subject,
      ledgerEntries: item.ledgerEntries,
      mode:
        item.subject.status === "OFFBOARDING_SCHEDULED"
          ? "SCHEDULED"
          : "IMMEDIATE",
      hasAutoRevocations: false,
      previousJobId: null,
      replayed: true,
      statusCode: existing.responseStatus,
    })),
    replayed: true,
    statusCode: existing.responseStatus,
  };
}
