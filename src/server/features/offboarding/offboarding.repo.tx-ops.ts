import { and, eq } from "drizzle-orm";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
} from "../../db/schema.ts";
import { NotFoundError, StateTransitionError } from "../../shared/errors.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import type { ActorContext } from "../../shared/types.ts";
import {
  listEntriesInTx,
  resolveOffboardEntryTransition,
  rollupSubjectInTx,
  type TxExecutor,
} from "../jobs/boss.repo.helpers.ts";
import { shouldScheduleEntryRevocation } from "./offboarding.repo.helpers.ts";
import type {
  AccessSubjectRecord,
  OffboardSubjectResult,
} from "./offboarding.repo.types.ts";

/**
 * Loads a subject inside a transaction, throwing `NotFoundError` if missing.
 */
export async function loadSubjectInTx(
  tx: TxExecutor,
  organizationId: string,
  subjectId: string,
): Promise<AccessSubjectRecord> {
  const [subject] = await tx
    .select()
    .from(accessSubjects)
    .where(
      and(
        eq(accessSubjects.organizationId, organizationId),
        eq(accessSubjects.id, subjectId),
      ),
    )
    .limit(1);
  if (!subject) {
    throw new NotFoundError("Access subject not found");
  }
  return subject;
}

async function applyImmediateOffboardInTx(
  tx: TxExecutor,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
): Promise<OffboardSubjectResult> {
  transitionSubjectStatus(subject.status, "OFFBOARDING_IN_PROGRESS", {
    actorRole: actor.actorRole,
  });

  const [updated] = await tx
    .update(accessSubjects)
    .set({
      status: "OFFBOARDING_IN_PROGRESS",
      offboardEffectiveAt: effectiveAt,
      offboardJobId: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(accessSubjects.organizationId, subject.organizationId),
        eq(accessSubjects.id, subject.id),
        eq(accessSubjects.status, subject.status),
      ),
    )
    .returning();
  if (!updated) {
    throw new StateTransitionError(
      "Subject status changed concurrently; offboarding aborted",
    );
  }

  const entries = await listEntriesInTx(tx, subject.organizationId, subject.id);
  let hasAutoRevocations = false;
  for (const entry of entries) {
    const plan = resolveOffboardEntryTransition(entry, now);
    if (!plan) continue;
    await tx
      .update(accessLedgerEntries)
      .set({
        status: plan.nextStatus,
        revokedAt: plan.revokedAt,
        updatedBy: actor.actorId,
        updatedAt: now,
      })
      .where(eq(accessLedgerEntries.id, entry.id));
    if (plan.hasAutoRevocation) {
      hasAutoRevocations = true;
    }
  }

  await tx.insert(auditLogs).values({
    organizationId: subject.organizationId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action: "offboarding.triggered",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: {
      mode: "IMMEDIATE",
      previousStatus: subject.status,
      effectiveAt: effectiveAt.toISOString(),
    },
  });

  await rollupSubjectInTx(tx, updated, subject.id, now);
  const finalSubject = await loadSubjectInTx(
    tx,
    subject.organizationId,
    subject.id,
  );
  const finalEntries = await listEntriesInTx(
    tx,
    subject.organizationId,
    subject.id,
  );

  return {
    subject: finalSubject,
    ledgerEntries: finalEntries,
    mode: "IMMEDIATE",
    hasAutoRevocations,
    previousJobId: subject.offboardJobId,
    replayed: false,
    statusCode: 200,
  };
}

async function applyScheduledOffboardInTx(
  tx: TxExecutor,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
): Promise<OffboardSubjectResult> {
  if (subject.status !== "ACTIVE") {
    throw new StateTransitionError(
      `Scheduled offboarding requires ACTIVE subject status, got ${subject.status}`,
    );
  }
  transitionSubjectStatus(subject.status, "OFFBOARDING_SCHEDULED", {
    actorRole: actor.actorRole,
  });

  const [updated] = await tx
    .update(accessSubjects)
    .set({
      status: "OFFBOARDING_SCHEDULED",
      offboardEffectiveAt: effectiveAt,
      updatedAt: now,
    })
    .where(
      and(
        eq(accessSubjects.organizationId, subject.organizationId),
        eq(accessSubjects.id, subject.id),
        eq(accessSubjects.status, subject.status),
      ),
    )
    .returning();
  if (!updated) {
    throw new StateTransitionError(
      "Subject status changed concurrently; scheduled offboarding aborted",
    );
  }

  const entries = await listEntriesInTx(tx, subject.organizationId, subject.id);
  for (const entry of entries) {
    if (!shouldScheduleEntryRevocation(entry.status)) continue;
    const nextStatus = transitionLedgerStatus(
      entry.status,
      "REVOCATION_SCHEDULED",
      { actorRole: actor.actorRole },
    );
    await tx
      .update(accessLedgerEntries)
      .set({
        status: nextStatus,
        updatedBy: actor.actorId,
        updatedAt: now,
      })
      .where(eq(accessLedgerEntries.id, entry.id));
  }

  await tx.insert(auditLogs).values({
    organizationId: subject.organizationId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action: "offboarding.scheduled",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: {
      mode: "SCHEDULED",
      previousStatus: subject.status,
      effectiveAt: effectiveAt.toISOString(),
    },
  });

  const finalEntries = await listEntriesInTx(
    tx,
    subject.organizationId,
    subject.id,
  );
  return {
    subject: updated,
    ledgerEntries: finalEntries,
    mode: "SCHEDULED",
    hasAutoRevocations: false,
    previousJobId: subject.offboardJobId,
    replayed: false,
    statusCode: 200,
  };
}

/**
 * Applies immediate or scheduled offboarding transitions for a single subject inside a transaction.
 */
export function applyOffboardByEffectiveAtInTx(
  tx: TxExecutor,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
): Promise<OffboardSubjectResult> {
  if (effectiveAt.getTime() <= now.getTime()) {
    return applyImmediateOffboardInTx(tx, subject, effectiveAt, now, actor);
  }
  return applyScheduledOffboardInTx(tx, subject, effectiveAt, now, actor);
}
