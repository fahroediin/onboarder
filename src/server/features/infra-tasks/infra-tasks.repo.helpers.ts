import { and, asc, eq } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
} from "../../db/schema.ts";
import { StateTransitionError, ValidationError } from "../../shared/errors.ts";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import type { ActorContext, LedgerStatus } from "../../shared/types.ts";
import { validateCompanyEmail } from "../onboarding/onboarding.schemas.ts";
import type { InfraTaskKind } from "./infra-tasks.schemas.ts";

export type AccessSubjectRecord = typeof accessSubjects.$inferSelect;
export type AccessLedgerEntryRecord = typeof accessLedgerEntries.$inferSelect;

export type TxExecutor = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

export interface InfraTaskItem {
  entry: AccessLedgerEntryRecord;
  subject: AccessSubjectRecord;
  taskKind: InfraTaskKind;
}

export interface CompleteTaskResult {
  entry: AccessLedgerEntryRecord;
  subject: AccessSubjectRecord;
}

export interface CompleteProvisionRepoInput {
  organizationId: string;
  entryId: string;
  actor: ActorContext;
  companyEmail: string | null;
  externalIdentifier: string | null;
  evidenceNote: string | null;
  companyEmailDomain: string;
}

export interface CompleteRevocationRepoInput {
  organizationId: string;
  entryId: string;
  actor: ActorContext;
  evidenceNote: string | null;
}

export interface PreparedProvisionPlan {
  nextStatus: LedgerStatus;
  companyEmail: string | null;
  externalIdentifier: string | null;
  evidenceNote: string | null;
}

/**
 * Classifies an open ledger entry as a PROVISION or REVOCATION task.
 */
export function deriveTaskKind(status: LedgerStatus): InfraTaskKind {
  return status === "REVOCATION_PENDING" || status === "REVOCATION_FAILED"
    ? "REVOCATION"
    : "PROVISION";
}

/**
 * Validates state-machine, AUTO_API override, and MAIL_ROUNDCUBE rules before provisioning.
 */
export function resolveProvisionPlan(
  entry: AccessLedgerEntryRecord,
  input: Pick<
    CompleteProvisionRepoInput,
    | "actor"
    | "companyEmail"
    | "externalIdentifier"
    | "evidenceNote"
    | "companyEmailDomain"
  >,
): PreparedProvisionPlan {
  const nextStatus = transitionLedgerStatus(entry.status, "PROVISIONED", {
    actorRole: input.actor.actorRole,
  });

  if (entry.status !== "PENDING_EXECUTION" && entry.status !== "FAILED") {
    throw new StateTransitionError(
      `Ledger entry in status ${entry.status} is not awaiting provisioning`,
    );
  }

  if (entry.executionMode === "AUTO_API" && entry.status !== "FAILED") {
    throw new StateTransitionError(
      "Manual completion is not allowed for AUTO_API entries unless status is FAILED",
    );
  }

  if (entry.provider === "MAIL_ROUNDCUBE") {
    if (!input.companyEmail) {
      throw new ValidationError(
        "companyEmail is required when completing MAIL_ROUNDCUBE provision",
      );
    }
    const validEmail = validateCompanyEmail(
      input.companyEmail,
      input.companyEmailDomain,
    );
    return {
      nextStatus,
      companyEmail: validEmail,
      externalIdentifier: validEmail,
      evidenceNote: input.evidenceNote ?? entry.evidenceNote,
    };
  }

  return {
    nextStatus,
    companyEmail: null,
    externalIdentifier: input.externalIdentifier ?? entry.externalIdentifier,
    evidenceNote: input.evidenceNote ?? entry.evidenceNote,
  };
}

/**
 * Validates state-machine and AUTO_API override rules before confirming manual revocation.
 */
export function resolveRevocationPlan(
  entry: AccessLedgerEntryRecord,
  actor: ActorContext,
): LedgerStatus {
  const nextStatus = transitionLedgerStatus(entry.status, "REVOKED", {
    actorRole: actor.actorRole,
  });

  if (
    entry.status !== "REVOCATION_PENDING" &&
    entry.status !== "REVOCATION_FAILED"
  ) {
    throw new StateTransitionError(
      `Ledger entry in status ${entry.status} is not awaiting manual revocation`,
    );
  }

  if (
    entry.executionMode === "AUTO_API" &&
    entry.status !== "REVOCATION_FAILED"
  ) {
    throw new StateTransitionError(
      "Manual revocation is not allowed for AUTO_API entries unless status is REVOCATION_FAILED",
    );
  }

  return nextStatus;
}

/**
 * Lists all ledger entries for a subject within an active transaction.
 */
export async function listSubjectEntriesInTx(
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
    .orderBy(
      asc(accessLedgerEntries.stage),
      asc(accessLedgerEntries.createdAt),
      asc(accessLedgerEntries.provider),
    );
}

/**
 * Evaluates and applies subject ACTIVE or OFFBOARDED roll-up inside a transaction with optimistic CAS.
 */
export async function applySubjectRollupInTx(
  tx: TxExecutor,
  subject: AccessSubjectRecord,
  actor: ActorContext,
  triggerEntryId: string,
  now: Date,
): Promise<AccessSubjectRecord> {
  const entries = await listSubjectEntriesInTx(
    tx,
    subject.organizationId,
    subject.id,
  );
  const nextSubjectStatus = resolveSubjectRollupTransition(
    subject.status,
    entries,
  );
  if (!nextSubjectStatus) {
    return subject;
  }

  transitionSubjectStatus(subject.status, nextSubjectStatus, {
    actorRole: actor.actorRole,
    allRequiredProvisioned: nextSubjectStatus === "ACTIVE",
    allEntriesRevoked: nextSubjectStatus === "OFFBOARDED",
  });

  const [updatedSubject] = await tx
    .update(accessSubjects)
    .set({ status: nextSubjectStatus, updatedAt: now })
    .where(
      and(
        eq(accessSubjects.organizationId, subject.organizationId),
        eq(accessSubjects.id, subject.id),
        eq(accessSubjects.status, subject.status),
      ),
    )
    .returning();

  if (!updatedSubject) {
    throw new StateTransitionError(
      "Subject status changed concurrently; roll-up aborted",
    );
  }

  await tx.insert(auditLogs).values({
    organizationId: subject.organizationId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action:
      nextSubjectStatus === "ACTIVE"
        ? "subject.activated"
        : "subject.offboarded",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: {
      previousStatus: subject.status,
      nextStatus: nextSubjectStatus,
      triggerEntryId,
    },
  });

  return updatedSubject;
}
