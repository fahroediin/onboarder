import { and, eq, ne } from "drizzle-orm";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
  idempotencyKeys,
} from "../../db/schema.ts";
import { StateTransitionError } from "../../shared/errors.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import type { ActorContext } from "../../shared/types.ts";
import { listEntriesInTx, type TxExecutor } from "../jobs/boss.repo.helpers.ts";
import { findIdempotencyRecord } from "../onboarding/onboarding.repo.helpers.ts";
import { resolveBatchSubjectsOrThrow } from "./offboarding.repo.helpers.ts";
import {
  applyOffboardByEffectiveAtInTx,
  loadSubjectInTx,
} from "./offboarding.repo.tx-ops.ts";
import {
  replayBatchOffboardIdempotency,
  replaySingleOffboardIdempotency,
  type BatchOffboardResult,
  type CancelOffboardResult,
  type OffboardSubjectResult,
  type TriggerBatchOffboardRepoInput,
  type TriggerOffboardRepoInput,
} from "./offboarding.repo.types.ts";

/**
 * Executes single-subject offboarding atomically with optional idempotency storage.
 */
export async function executeSingleOffboardInTx(
  tx: TxExecutor,
  input: TriggerOffboardRepoInput,
): Promise<OffboardSubjectResult> {
  if (input.idempotency) {
    const existing = await findIdempotencyRecord(
      tx,
      input.organizationId,
      input.idempotency.endpoint,
      input.idempotency.key,
    );
    if (existing) {
      return replaySingleOffboardIdempotency(
        existing,
        input.idempotency.requestHash,
      );
    }
  }

  const subject = await loadSubjectInTx(
    tx,
    input.organizationId,
    input.subjectId,
  );
  const result = await applyOffboardByEffectiveAtInTx(
    tx,
    subject,
    input.effectiveAt,
    input.now,
    input.actor,
  );

  if (input.idempotency) {
    await tx.insert(idempotencyKeys).values({
      organizationId: input.organizationId,
      endpoint: input.idempotency.endpoint,
      key: input.idempotency.key,
      requestHash: input.idempotency.requestHash,
      responseStatus: 200,
      responseBody: {
        subject: result.subject,
        ledgerEntries: result.ledgerEntries,
      },
    });
  }

  return result;
}

/**
 * Validates and executes batch offboarding atomically, throwing before any mutation if unresolved/duplicate items exist.
 */
export async function executeBatchOffboardInTx(
  tx: TxExecutor,
  input: TriggerBatchOffboardRepoInput,
): Promise<BatchOffboardResult> {
  if (input.idempotency) {
    const existing = await findIdempotencyRecord(
      tx,
      input.organizationId,
      input.idempotency.endpoint,
      input.idempotency.key,
    );
    if (existing) {
      return replayBatchOffboardIdempotency(
        existing,
        input.idempotency.requestHash,
      );
    }
  }

  const activeSubjects = await tx
    .select()
    .from(accessSubjects)
    .where(
      and(
        eq(accessSubjects.organizationId, input.organizationId),
        ne(accessSubjects.status, "OFFBOARDED"),
      ),
    );
  const resolved = resolveBatchSubjectsOrThrow(activeSubjects, input.items);
  for (const item of resolved) {
    if (
      item.effectiveAt.getTime() > input.now.getTime() &&
      item.subject.status !== "ACTIVE"
    ) {
      throw new StateTransitionError(
        `Scheduled offboarding requires ACTIVE subject status, got ${item.subject.status}`,
      );
    }
  }

  const results: OffboardSubjectResult[] = [];
  for (const item of resolved) {
    results.push(
      await applyOffboardByEffectiveAtInTx(
        tx,
        item.subject,
        item.effectiveAt,
        input.now,
        input.actor,
      ),
    );
  }

  if (input.idempotency) {
    await tx.insert(idempotencyKeys).values({
      organizationId: input.organizationId,
      endpoint: input.idempotency.endpoint,
      key: input.idempotency.key,
      requestHash: input.idempotency.requestHash,
      responseStatus: 200,
      responseBody: {
        items: results.map((r) => ({
          subject: r.subject,
          ledgerEntries: r.ledgerEntries,
        })),
      },
    });
  }

  return { items: results, replayed: false, statusCode: 200 };
}

/**
 * Cancels a scheduled offboard back to ACTIVE and restores REVOCATION_SCHEDULED ledger entries.
 */
export async function cancelScheduledOffboardInTx(
  tx: TxExecutor,
  organizationId: string,
  subjectId: string,
  actor: ActorContext,
  now: Date,
): Promise<CancelOffboardResult> {
  const subject = await loadSubjectInTx(tx, organizationId, subjectId);
  transitionSubjectStatus(subject.status, "ACTIVE", {
    actorRole: actor.actorRole,
  });

  const [updated] = await tx
    .update(accessSubjects)
    .set({
      status: "ACTIVE",
      offboardEffectiveAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(accessSubjects.organizationId, organizationId),
        eq(accessSubjects.id, subject.id),
        eq(accessSubjects.status, "OFFBOARDING_SCHEDULED"),
      ),
    )
    .returning();
  if (!updated) {
    throw new StateTransitionError(
      "Subject status changed concurrently; cancellation aborted",
    );
  }

  const entries = await listEntriesInTx(tx, organizationId, subject.id);
  for (const entry of entries) {
    if (entry.status !== "REVOCATION_SCHEDULED") continue;
    const nextStatus = transitionLedgerStatus(entry.status, "PROVISIONED", {
      actorRole: actor.actorRole,
    });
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
    organizationId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action: "offboarding.cancelled",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: {
      previousJobId: subject.offboardJobId,
    },
  });

  const finalEntries = await listEntriesInTx(tx, organizationId, subject.id);
  return {
    subject: updated,
    ledgerEntries: finalEntries,
    previousJobId: subject.offboardJobId,
  };
}
