import { and, asc, eq } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
} from "../../db/schema.ts";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import type { ActorContext, LedgerStatus } from "../../shared/types.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "../onboarding/onboarding.repo.types.ts";

export const SYSTEM_ACTOR: ActorContext = {
  actorType: "SYSTEM",
  actorId: null,
  actorRole: "SYSTEM",
};

export type TxExecutor = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

export type ProvisionOutcome =
  | { kind: "MANUAL_TASK" }
  | {
      kind: "PROVISIONED";
      externalIdentifier: string | null;
      evidenceNote?: string;
    }
  | { kind: "FAILED"; errorMessage: string };

export type RevocationOutcome =
  | { kind: "MANUAL_TASK" }
  | { kind: "REVOKED"; evidenceNote?: string }
  | { kind: "REVOCATION_FAILED"; errorMessage: string };

export interface OffboardEntryTransition {
  nextStatus: LedgerStatus;
  revokedAt: Date | null;
  hasAutoRevocation: boolean;
}

/**
 * Resolves and validates the ledger transition when an offboard executes for a subject.
 */
export function resolveOffboardEntryTransition(
  entry: AccessLedgerEntryRecord,
  now: Date,
): OffboardEntryTransition | null {
  if (entry.status === "REVOKED" || entry.status === "REVOCATION_PENDING") {
    return null;
  }
  const isUnprovisionedAuto =
    entry.executionMode === "AUTO_API" &&
    (entry.status === "PENDING_EXECUTION" || entry.status === "FAILED") &&
    entry.provisionedAt === null &&
    entry.externalIdentifier === null;
  const nextStatus: LedgerStatus =
    entry.status === "PENDING_PREREQUISITE" || isUnprovisionedAuto
      ? "REVOKED"
      : "REVOCATION_PENDING";
  transitionLedgerStatus(entry.status, nextStatus, {
    actorRole: SYSTEM_ACTOR.actorRole,
  });
  return {
    nextStatus,
    revokedAt: nextStatus === "REVOKED" ? now : entry.revokedAt,
    hasAutoRevocation:
      nextStatus === "REVOCATION_PENDING" && entry.executionMode === "AUTO_API",
  };
}

/**
 * Builds the ledger column update and audit action for an AUTO_API provision outcome.
 */
export function buildProvisionUpdateFields(
  entry: AccessLedgerEntryRecord,
  outcome: Exclude<ProvisionOutcome, { kind: "MANUAL_TASK" }>,
  now: Date,
): {
  setValues: Partial<AccessLedgerEntryRecord>;
  auditAction: string;
  auditMetadata: Record<string, unknown>;
} {
  if (outcome.kind === "PROVISIONED") {
    return {
      setValues: {
        status: "PROVISIONED",
        externalIdentifier: outcome.externalIdentifier,
        evidenceNote: outcome.evidenceNote ?? entry.evidenceNote,
        lastError: null,
        provisionedAt: now,
        updatedAt: now,
      },
      auditAction: "provisioning.auto_succeeded",
      auditMetadata: {
        entryId: entry.id,
        provider: entry.provider,
        nextStatus: "PROVISIONED",
      },
    };
  }
  return {
    setValues: {
      status: "FAILED",
      lastError: outcome.errorMessage,
      updatedAt: now,
    },
    auditAction: "provisioning.auto_failed",
    auditMetadata: {
      entryId: entry.id,
      provider: entry.provider,
      nextStatus: "FAILED",
      errorMessage: outcome.errorMessage,
    },
  };
}

/**
 * Builds the ledger column update and audit action for an AUTO_API revocation outcome.
 */
export function buildRevocationUpdateFields(
  entry: AccessLedgerEntryRecord,
  outcome: Exclude<RevocationOutcome, { kind: "MANUAL_TASK" }>,
  now: Date,
): {
  setValues: Partial<AccessLedgerEntryRecord>;
  auditAction: string;
  auditMetadata: Record<string, unknown>;
} {
  if (outcome.kind === "REVOKED") {
    return {
      setValues: {
        status: "REVOKED",
        revokedAt: now,
        evidenceNote: outcome.evidenceNote ?? entry.evidenceNote,
        lastError: null,
        updatedAt: now,
      },
      auditAction: "revocation.auto_succeeded",
      auditMetadata: {
        entryId: entry.id,
        provider: entry.provider,
        nextStatus: "REVOKED",
      },
    };
  }
  return {
    setValues: {
      status: "REVOCATION_FAILED",
      lastError: outcome.errorMessage,
      updatedAt: now,
    },
    auditAction: "revocation.auto_failed",
    auditMetadata: {
      entryId: entry.id,
      provider: entry.provider,
      nextStatus: "REVOCATION_FAILED",
      errorMessage: outcome.errorMessage,
    },
  };
}

export async function listEntriesInTx(
  tx: TxExecutor,
  organizationId: string,
  subjectId: string,
): Promise<AccessLedgerEntryRecord[]> {
  return tx
    .select()
    .from(accessLedgerEntries)
    .where(
      and(
        eq(accessLedgerEntries.organizationId, organizationId),
        eq(accessLedgerEntries.subjectId, subjectId),
      ),
    )
    .orderBy(asc(accessLedgerEntries.stage), asc(accessLedgerEntries.provider));
}

export async function loadEntryAndSubjectInTx(
  tx: TxExecutor,
  organizationId: string,
  entryId: string,
): Promise<{
  entry: AccessLedgerEntryRecord;
  subject: AccessSubjectRecord;
} | null> {
  const [entry] = await tx
    .select()
    .from(accessLedgerEntries)
    .where(
      and(
        eq(accessLedgerEntries.organizationId, organizationId),
        eq(accessLedgerEntries.id, entryId),
      ),
    )
    .limit(1);
  if (!entry) return null;

  const [subject] = await tx
    .select()
    .from(accessSubjects)
    .where(
      and(
        eq(accessSubjects.organizationId, organizationId),
        eq(accessSubjects.id, entry.subjectId),
      ),
    )
    .limit(1);
  return subject ? { entry, subject } : null;
}

export async function rollupSubjectInTx(
  tx: TxExecutor,
  subject: AccessSubjectRecord,
  triggerEntryId: string,
  now: Date,
): Promise<void> {
  const entries = await listEntriesInTx(tx, subject.organizationId, subject.id);
  const nextStatus = resolveSubjectRollupTransition(subject.status, entries);
  if (!nextStatus) return;

  transitionSubjectStatus(subject.status, nextStatus, {
    actorRole: SYSTEM_ACTOR.actorRole,
    allRequiredProvisioned: nextStatus === "ACTIVE",
    allEntriesRevoked: nextStatus === "OFFBOARDED",
  });

  const [updated] = await tx
    .update(accessSubjects)
    .set({ status: nextStatus, updatedAt: now })
    .where(
      and(
        eq(accessSubjects.organizationId, subject.organizationId),
        eq(accessSubjects.id, subject.id),
        eq(accessSubjects.status, subject.status),
      ),
    )
    .returning();
  if (!updated) return;

  await tx.insert(auditLogs).values({
    organizationId: subject.organizationId,
    actorType: SYSTEM_ACTOR.actorType,
    actorId: SYSTEM_ACTOR.actorId,
    action:
      nextStatus === "ACTIVE" ? "subject.activated" : "subject.offboarded",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: {
      previousStatus: subject.status,
      nextStatus,
      triggerEntryId,
    },
  });
}
