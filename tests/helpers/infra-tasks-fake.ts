import { randomUUID } from "node:crypto";
import {
  deriveTaskKind,
  resolveProvisionPlan,
  resolveRevocationPlan,
  type AccessLedgerEntryRecord,
  type AccessSubjectRecord,
  type CompleteProvisionRepoInput,
  type CompleteRevocationRepoInput,
  type CompleteTaskResult,
  type InfraTaskItem,
  type InfraTasksRepo,
} from "../../src/server/features/infra-tasks/infra-tasks.repo";
import type { InfraTaskKind } from "../../src/server/features/infra-tasks/infra-tasks.schemas";
import {
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import {
  resolveSubjectRollupTransition,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine";
import type { ActorContext } from "../../src/server/shared/types";
import { withStoreLock, type FakeLedgerStore } from "./onboarding-records";

function isOpenProvisionEntry(entry: AccessLedgerEntryRecord): boolean {
  return (
    (entry.executionMode === "MANUAL_TASK" &&
      entry.status === "PENDING_EXECUTION") ||
    entry.status === "FAILED"
  );
}

function isOpenRevocationEntry(entry: AccessLedgerEntryRecord): boolean {
  return (
    (entry.executionMode === "MANUAL_TASK" &&
      entry.status === "REVOCATION_PENDING") ||
    entry.status === "REVOCATION_FAILED"
  );
}

/**
 * In-memory InfraTasksRepo fake sharing FakeLedgerStore with InMemoryOnboardingRepo.
 */
export class InMemoryInfraTasksRepo implements InfraTasksRepo {
  constructor(private readonly store: FakeLedgerStore) {}

  private subjectEntries(
    organizationId: string,
    subjectId: string,
  ): AccessLedgerEntryRecord[] {
    return [...this.store.entriesById.values()].filter(
      (e) => e.organizationId === organizationId && e.subjectId === subjectId,
    );
  }

  private applyRollup(
    subject: AccessSubjectRecord,
    actor: ActorContext,
    triggerEntryId: string,
    now: Date,
  ): AccessSubjectRecord {
    const entries = this.subjectEntries(subject.organizationId, subject.id);
    const nextStatus = resolveSubjectRollupTransition(subject.status, entries);
    if (!nextStatus) {
      return subject;
    }

    transitionSubjectStatus(subject.status, nextStatus, {
      actorRole: actor.actorRole,
      allRequiredProvisioned: nextStatus === "ACTIVE",
      allEntriesRevoked: nextStatus === "OFFBOARDED",
    });

    const updated: AccessSubjectRecord = {
      ...subject,
      status: nextStatus,
      updatedAt: now,
    };
    this.store.subjectsById.set(updated.id, updated);
    this.store.audits.push({
      id: randomUUID(),
      organizationId: subject.organizationId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action:
        nextStatus === "ACTIVE" ? "subject.activated" : "subject.offboarded",
      entityType: "ACCESS_SUBJECT",
      entityId: subject.id,
      metadata: {
        previousStatus: subject.status,
        nextStatus,
        triggerEntryId,
      },
      createdAt: now,
    });
    return updated;
  }

  async listOpenTasks(
    organizationId: string,
    kind?: InfraTaskKind,
  ): Promise<InfraTaskItem[]> {
    const items: InfraTaskItem[] = [];
    for (const entry of this.store.entriesById.values()) {
      if (entry.organizationId !== organizationId) continue;
      const matches =
        kind === "PROVISION"
          ? isOpenProvisionEntry(entry)
          : kind === "REVOCATION"
            ? isOpenRevocationEntry(entry)
            : isOpenProvisionEntry(entry) || isOpenRevocationEntry(entry);
      if (!matches) continue;
      const subject = this.store.subjectsById.get(entry.subjectId);
      if (!subject || subject.organizationId !== organizationId) continue;
      items.push({ entry, subject, taskKind: deriveTaskKind(entry.status) });
    }
    return items.sort(
      (a, b) =>
        a.entry.createdAt.getTime() - b.entry.createdAt.getTime() ||
        a.entry.stage - b.entry.stage ||
        a.entry.provider.localeCompare(b.entry.provider),
    );
  }

  async completeProvisionAtomic(
    input: CompleteProvisionRepoInput,
  ): Promise<CompleteTaskResult> {
    return withStoreLock(this.store, `entry:${input.entryId}`, async () => {
      await Promise.resolve();
      const entry = this.store.entriesById.get(input.entryId);
      if (!entry || entry.organizationId !== input.organizationId) {
        throw new NotFoundError("Ledger entry not found");
      }
      const subject = this.store.subjectsById.get(entry.subjectId);
      if (!subject || subject.organizationId !== input.organizationId) {
        throw new NotFoundError("Access subject not found");
      }

      const plan = resolveProvisionPlan(entry, input);
      const now = new Date();
      const latest = this.store.entriesById.get(input.entryId);
      if (!latest || latest.status !== entry.status) {
        throw new StateTransitionError(
          "Ledger entry status changed concurrently; provision aborted",
        );
      }

      const updatedEntry: AccessLedgerEntryRecord = {
        ...latest,
        status: plan.nextStatus,
        externalIdentifier: plan.externalIdentifier,
        evidenceNote: plan.evidenceNote,
        lastError: null,
        provisionedAt: now,
        updatedBy: input.actor.actorId,
        updatedAt: now,
      };
      this.store.entriesById.set(updatedEntry.id, updatedEntry);

      let currentSubject = subject;
      if (plan.companyEmail !== null) {
        currentSubject = {
          ...subject,
          companyEmail: plan.companyEmail,
          updatedAt: now,
        };
        this.store.subjectsById.set(currentSubject.id, currentSubject);
      }

      const finalSubject = this.applyRollup(
        currentSubject,
        input.actor,
        updatedEntry.id,
        now,
      );

      this.store.audits.push({
        id: randomUUID(),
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
          subjectStatus: finalSubject.status,
        },
        createdAt: now,
      });

      return { entry: updatedEntry, subject: finalSubject };
    });
  }

  async completeRevocationAtomic(
    input: CompleteRevocationRepoInput,
  ): Promise<CompleteTaskResult> {
    return withStoreLock(this.store, `entry:${input.entryId}`, async () => {
      await Promise.resolve();
      const entry = this.store.entriesById.get(input.entryId);
      if (!entry || entry.organizationId !== input.organizationId) {
        throw new NotFoundError("Ledger entry not found");
      }
      const subject = this.store.subjectsById.get(entry.subjectId);
      if (!subject || subject.organizationId !== input.organizationId) {
        throw new NotFoundError("Access subject not found");
      }

      const nextStatus = resolveRevocationPlan(entry, input.actor);
      const now = new Date();
      const latest = this.store.entriesById.get(input.entryId);
      if (!latest || latest.status !== entry.status) {
        throw new StateTransitionError(
          "Ledger entry status changed concurrently; revocation aborted",
        );
      }

      const updatedEntry: AccessLedgerEntryRecord = {
        ...latest,
        status: nextStatus,
        revokedAt: now,
        evidenceNote: input.evidenceNote ?? entry.evidenceNote,
        lastError: null,
        updatedBy: input.actor.actorId,
        updatedAt: now,
      };
      this.store.entriesById.set(updatedEntry.id, updatedEntry);

      const finalSubject = this.applyRollup(
        subject,
        input.actor,
        updatedEntry.id,
        now,
      );

      this.store.audits.push({
        id: randomUUID(),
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
        createdAt: now,
      });

      return { entry: updatedEntry, subject: finalSubject };
    });
  }

  async rollupSubjectToActiveAtomic(
    organizationId: string,
    subjectId: string,
    actor: ActorContext,
    triggerEntryId: string,
  ): Promise<AccessSubjectRecord> {
    const subject = this.store.subjectsById.get(subjectId);
    if (!subject || subject.organizationId !== organizationId) {
      throw new NotFoundError("Access subject not found");
    }
    return this.applyRollup(subject, actor, triggerEntryId, new Date());
  }
}
