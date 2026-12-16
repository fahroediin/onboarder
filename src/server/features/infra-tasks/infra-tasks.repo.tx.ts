import { and, eq } from "drizzle-orm";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
} from "../../db/schema.ts";
import { NotFoundError, StateTransitionError } from "../../shared/errors.ts";
import {
  applySubjectRollupInTx,
  resolveProvisionPlan,
  resolveRevocationPlan,
  type AccessLedgerEntryRecord,
  type AccessSubjectRecord,
  type CompleteProvisionRepoInput,
  type CompleteRevocationRepoInput,
  type CompleteTaskResult,
  type TxExecutor,
} from "./infra-tasks.repo.helpers.ts";

/**
 * Loads a ledger entry and its owning access subject within an active transaction.
 */
export async function findEntryAndSubjectInTx(
  tx: TxExecutor,
  organizationId: string,
  entryId: string,
): Promise<{ entry: AccessLedgerEntryRecord; subject: AccessSubjectRecord }> {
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
  if (!entry) {
    throw new NotFoundError("Ledger entry not found");
  }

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
  if (!subject) {
    throw new NotFoundError("Access subject not found");
  }

  return { entry, subject };
}

/**
 * Executes manual provision completion, optimistic CAS update, subject roll-up, and audit logging.
 */
export async function executeProvisionInTx(
  tx: TxExecutor,
  input: CompleteProvisionRepoInput,
): Promise<CompleteTaskResult> {
  const now = new Date();
  const { entry, subject } = await findEntryAndSubjectInTx(
    tx,
    input.organizationId,
    input.entryId,
  );
  const plan = resolveProvisionPlan(entry, input);

  const [updatedEntry] = await tx
    .update(accessLedgerEntries)
    .set({
      status: plan.nextStatus,
      externalIdentifier: plan.externalIdentifier,
      evidenceNote: plan.evidenceNote,
      lastError: null,
      provisionedAt: now,
      updatedBy: input.actor.actorId,
      updatedAt: now,
    })
    .where(
      and(
        eq(accessLedgerEntries.organizationId, input.organizationId),
        eq(accessLedgerEntries.id, input.entryId),
        eq(accessLedgerEntries.status, entry.status),
      ),
    )
    .returning();

  if (!updatedEntry) {
    throw new StateTransitionError(
      "Ledger entry status changed concurrently; provision aborted",
    );
  }

  let currentSubject = subject;
  if (plan.companyEmail !== null) {
    const [withEmail] = await tx
      .update(accessSubjects)
      .set({ companyEmail: plan.companyEmail, updatedAt: now })
      .where(
        and(
          eq(accessSubjects.organizationId, input.organizationId),
          eq(accessSubjects.id, subject.id),
        ),
      )
      .returning();
    if (withEmail) {
      currentSubject = withEmail;
    }
  }

  const finalSubject = await applySubjectRollupInTx(
    tx,
    currentSubject,
    input.actor,
    updatedEntry.id,
    now,
  );

  await tx.insert(auditLogs).values({
    organizationId: input.organizationId,
    actorType: input.actor.actorType,
    actorId: input.actor.actorId,
    action: "infra_task.provision_completed",
    entityType: "ACCESS_SUBJECT",
    entityId: finalSubject.id,
    metadata: {
      entryId: updatedEntry.id,
      provider: updatedEntry.provider,
      previousStatus: entry.status,
      nextStatus: updatedEntry.status,
      externalIdentifier: updatedEntry.externalIdentifier,
      subjectStatus: finalSubject.status,
    },
  });

  return { entry: updatedEntry, subject: finalSubject };
}

/**
 * Executes manual revocation confirmation, optimistic CAS update, subject roll-up, and audit logging.
 */
export async function executeRevocationInTx(
  tx: TxExecutor,
  input: CompleteRevocationRepoInput,
): Promise<CompleteTaskResult> {
  const now = new Date();
  const { entry, subject } = await findEntryAndSubjectInTx(
    tx,
    input.organizationId,
    input.entryId,
  );
  const nextStatus = resolveRevocationPlan(entry, input.actor);

  const [updatedEntry] = await tx
    .update(accessLedgerEntries)
    .set({
      status: nextStatus,
      revokedAt: now,
      evidenceNote: input.evidenceNote ?? entry.evidenceNote,
      lastError: null,
      updatedBy: input.actor.actorId,
      updatedAt: now,
    })
    .where(
      and(
        eq(accessLedgerEntries.organizationId, input.organizationId),
        eq(accessLedgerEntries.id, input.entryId),
        eq(accessLedgerEntries.status, entry.status),
      ),
    )
    .returning();

  if (!updatedEntry) {
    throw new StateTransitionError(
      "Ledger entry status changed concurrently; revocation aborted",
    );
  }

  const finalSubject = await applySubjectRollupInTx(
    tx,
    subject,
    input.actor,
    updatedEntry.id,
    now,
  );

  await tx.insert(auditLogs).values({
    organizationId: input.organizationId,
    actorType: input.actor.actorType,
    actorId: input.actor.actorId,
    action: "infra_task.revocation_completed",
    entityType: "ACCESS_SUBJECT",
    entityId: finalSubject.id,
    metadata: {
      entryId: updatedEntry.id,
      provider: updatedEntry.provider,
      previousStatus: entry.status,
      nextStatus: updatedEntry.status,
      subjectStatus: finalSubject.status,
    },
  });

  return { entry: updatedEntry, subject: finalSubject };
}
