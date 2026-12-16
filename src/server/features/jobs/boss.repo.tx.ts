import { and, eq } from "drizzle-orm";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
} from "../../db/schema.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import {
  buildProvisionUpdateFields,
  buildRevocationUpdateFields,
  listEntriesInTx,
  loadEntryAndSubjectInTx,
  resolveOffboardEntryTransition,
  rollupSubjectInTx,
  SYSTEM_ACTOR,
  type ProvisionOutcome,
  type RevocationOutcome,
  type TxExecutor,
} from "./boss.repo.helpers.ts";

export {
  listEntriesInTx,
  loadEntryAndSubjectInTx,
  rollupSubjectInTx,
  SYSTEM_ACTOR,
  type ProvisionOutcome,
  type RevocationOutcome,
} from "./boss.repo.helpers.ts";

export interface ApplyProvisionInput {
  organizationId: string;
  entryId: string;
  outcome: ProvisionOutcome;
}

export interface ApplyRevocationInput {
  organizationId: string;
  entryId: string;
  outcome: RevocationOutcome;
}

export async function applyProvisionInTx(
  tx: TxExecutor,
  input: ApplyProvisionInput,
): Promise<void> {
  const loaded = await loadEntryAndSubjectInTx(
    tx,
    input.organizationId,
    input.entryId,
  );
  if (!loaded || loaded.entry.status !== "PENDING_EXECUTION") return;
  const { entry, subject } = loaded;
  const now = new Date();

  if (input.outcome.kind === "MANUAL_TASK") {
    await tx
      .update(accessLedgerEntries)
      .set({ executionMode: "MANUAL_TASK", updatedAt: now })
      .where(eq(accessLedgerEntries.id, entry.id));
    return;
  }

  const fields = buildProvisionUpdateFields(entry, input.outcome, now);
  transitionLedgerStatus(entry.status, fields.setValues.status ?? "FAILED", {
    actorRole: SYSTEM_ACTOR.actorRole,
  });

  const [updated] = await tx
    .update(accessLedgerEntries)
    .set(fields.setValues)
    .where(
      and(
        eq(accessLedgerEntries.id, entry.id),
        eq(accessLedgerEntries.status, entry.status),
      ),
    )
    .returning();
  if (!updated) return;

  await tx.insert(auditLogs).values({
    organizationId: input.organizationId,
    actorType: SYSTEM_ACTOR.actorType,
    actorId: SYSTEM_ACTOR.actorId,
    action: fields.auditAction,
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: fields.auditMetadata,
  });

  if (updated.status === "PROVISIONED") {
    await rollupSubjectInTx(tx, subject, entry.id, now);
  }
}

export async function applyRevocationInTx(
  tx: TxExecutor,
  input: ApplyRevocationInput,
): Promise<void> {
  const loaded = await loadEntryAndSubjectInTx(
    tx,
    input.organizationId,
    input.entryId,
  );
  if (!loaded || loaded.entry.status !== "REVOCATION_PENDING") return;
  const { entry, subject } = loaded;
  const now = new Date();

  if (input.outcome.kind === "MANUAL_TASK") {
    await tx
      .update(accessLedgerEntries)
      .set({ executionMode: "MANUAL_TASK", updatedAt: now })
      .where(eq(accessLedgerEntries.id, entry.id));
    return;
  }

  const fields = buildRevocationUpdateFields(entry, input.outcome, now);
  transitionLedgerStatus(
    entry.status,
    fields.setValues.status ?? "REVOCATION_FAILED",
    { actorRole: SYSTEM_ACTOR.actorRole },
  );

  const [updated] = await tx
    .update(accessLedgerEntries)
    .set(fields.setValues)
    .where(
      and(
        eq(accessLedgerEntries.id, entry.id),
        eq(accessLedgerEntries.status, entry.status),
      ),
    )
    .returning();
  if (!updated) return;

  await tx.insert(auditLogs).values({
    organizationId: input.organizationId,
    actorType: SYSTEM_ACTOR.actorType,
    actorId: SYSTEM_ACTOR.actorId,
    action: fields.auditAction,
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: fields.auditMetadata,
  });

  if (updated.status === "REVOKED") {
    await rollupSubjectInTx(tx, subject, entry.id, now);
  }
}

export async function executeOffboardInTx(
  tx: TxExecutor,
  organizationId: string,
  subjectId: string,
  now: Date = new Date(),
): Promise<{ executed: boolean; hasAutoRevocations: boolean }> {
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
  if (!subject || subject.status !== "OFFBOARDING_SCHEDULED") {
    return { executed: false, hasAutoRevocations: false };
  }

  transitionSubjectStatus(subject.status, "OFFBOARDING_IN_PROGRESS", {
    actorRole: SYSTEM_ACTOR.actorRole,
  });

  const [updatedSubject] = await tx
    .update(accessSubjects)
    .set({
      status: "OFFBOARDING_IN_PROGRESS",
      offboardJobId: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(accessSubjects.id, subject.id),
        eq(accessSubjects.status, "OFFBOARDING_SCHEDULED"),
      ),
    )
    .returning();
  if (!updatedSubject) {
    return { executed: false, hasAutoRevocations: false };
  }

  const entries = await listEntriesInTx(tx, organizationId, subject.id);
  let hasAutoRevocations = false;
  for (const entry of entries) {
    const plan = resolveOffboardEntryTransition(entry, now);
    if (!plan) continue;
    await tx
      .update(accessLedgerEntries)
      .set({
        status: plan.nextStatus,
        revokedAt: plan.revokedAt,
        updatedAt: now,
      })
      .where(eq(accessLedgerEntries.id, entry.id));
    if (plan.hasAutoRevocation) {
      hasAutoRevocations = true;
    }
  }

  await tx.insert(auditLogs).values({
    organizationId,
    actorType: SYSTEM_ACTOR.actorType,
    actorId: SYSTEM_ACTOR.actorId,
    action: "offboarding.executed",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: { previousStatus: subject.status },
  });

  await rollupSubjectInTx(tx, updatedSubject, subject.id, now);
  return { executed: true, hasAutoRevocations };
}
