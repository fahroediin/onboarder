import { randomUUID } from "node:crypto";
import {
  deriveTaskKind,
  resolveProvisionPlan,
  resolveRevocationPlan,
  type InfraTaskItem,
  type InfraTasksRepo,
} from "../../src/server/features/infra-tasks/infra-tasks.repo.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "../../src/server/features/onboarding/onboarding.repo.ts";
import {
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors.ts";
import {
  resolveSubjectRollupTransition,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine.ts";
import type { ActorContext } from "../../src/server/shared/types.ts";
import { withStoreLock, type E2eStore } from "./e2e-store.ts";

function entriesFor(
  store: E2eStore,
  orgId: string,
  subjectId: string,
): AccessLedgerEntryRecord[] {
  return [...store.entriesById.values()]
    .filter((e) => e.organizationId === orgId && e.subjectId === subjectId)
    .sort((a, b) => a.stage - b.stage || a.provider.localeCompare(b.provider));
}

function applyRollup(
  store: E2eStore,
  subject: AccessSubjectRecord,
  actor: ActorContext,
  triggerEntryId: string,
  now: Date,
): AccessSubjectRecord {
  const entries = entriesFor(store, subject.organizationId, subject.id);
  const nextStatus = resolveSubjectRollupTransition(subject.status, entries);
  if (!nextStatus) return subject;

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
  store.subjectsById.set(updated.id, updated);
  store.audits.push({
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

function isOpenTaskEntry(
  entry: AccessLedgerEntryRecord,
  kind?: "PROVISION" | "REVOCATION",
): boolean {
  const isProv =
    (entry.executionMode === "MANUAL_TASK" &&
      entry.status === "PENDING_EXECUTION") ||
    entry.status === "FAILED";
  const isRev =
    (entry.executionMode === "MANUAL_TASK" &&
      entry.status === "REVOCATION_PENDING") ||
    entry.status === "REVOCATION_FAILED";
  if (kind === "PROVISION") return isProv;
  if (kind === "REVOCATION") return isRev;
  return isProv || isRev;
}

export function createMemoryInfraTasksRepo(store: E2eStore): InfraTasksRepo {
  return {
    async listOpenTasks(organizationId, kind): Promise<InfraTaskItem[]> {
      const items: InfraTaskItem[] = [];
      for (const entry of store.entriesById.values()) {
        if (entry.organizationId !== organizationId) continue;
        if (!isOpenTaskEntry(entry, kind)) continue;
        const subject = store.subjectsById.get(entry.subjectId);
        if (!subject || subject.organizationId !== organizationId) continue;
        items.push({ entry, subject, taskKind: deriveTaskKind(entry.status) });
      }
      return items.sort(
        (a, b) =>
          a.entry.stage - b.entry.stage ||
          a.entry.provider.localeCompare(b.entry.provider),
      );
    },

    async completeProvisionAtomic(input) {
      return withStoreLock(store, `entry:${input.entryId}`, async () => {
        const entry = store.entriesById.get(input.entryId);
        if (!entry || entry.organizationId !== input.organizationId) {
          throw new NotFoundError("Ledger entry not found");
        }
        const subject = store.subjectsById.get(entry.subjectId);
        if (!subject || subject.organizationId !== input.organizationId) {
          throw new NotFoundError("Access subject not found");
        }
        const plan = resolveProvisionPlan(entry, input);
        const now = new Date();
        const updatedEntry: AccessLedgerEntryRecord = {
          ...entry,
          status: plan.nextStatus,
          externalIdentifier: plan.externalIdentifier,
          evidenceNote: plan.evidenceNote,
          lastError: null,
          provisionedAt: now,
          updatedBy: input.actor.actorId,
          updatedAt: now,
        };
        store.entriesById.set(updatedEntry.id, updatedEntry);

        const nextSubject: AccessSubjectRecord =
          plan.companyEmail !== null
            ? { ...subject, companyEmail: plan.companyEmail, updatedAt: now }
            : subject;
        if (plan.companyEmail !== null) {
          store.subjectsById.set(nextSubject.id, nextSubject);
        }
        const finalSubject = applyRollup(
          store,
          nextSubject,
          input.actor,
          updatedEntry.id,
          now,
        );
        return { entry: updatedEntry, subject: finalSubject };
      });
    },

    async completeRevocationAtomic(input) {
      return withStoreLock(store, `entry:${input.entryId}`, async () => {
        const entry = store.entriesById.get(input.entryId);
        if (!entry || entry.organizationId !== input.organizationId) {
          throw new NotFoundError("Ledger entry not found");
        }
        const subject = store.subjectsById.get(entry.subjectId);
        if (!subject || subject.organizationId !== input.organizationId) {
          throw new NotFoundError("Access subject not found");
        }
        const nextStatus = resolveRevocationPlan(entry, input.actor);
        const now = new Date();
        const updatedEntry: AccessLedgerEntryRecord = {
          ...entry,
          status: nextStatus,
          revokedAt: now,
          evidenceNote: input.evidenceNote ?? entry.evidenceNote,
          lastError: null,
          updatedBy: input.actor.actorId,
          updatedAt: now,
        };
        store.entriesById.set(updatedEntry.id, updatedEntry);

        const finalSubject = applyRollup(
          store,
          subject,
          input.actor,
          updatedEntry.id,
          now,
        );
        return { entry: updatedEntry, subject: finalSubject };
      });
    },

    async rollupSubjectToActiveAtomic(
      organizationId,
      subjectId,
      actor,
      triggerEntryId,
    ) {
      const subject = store.subjectsById.get(subjectId);
      if (!subject || subject.organizationId !== organizationId) {
        throw new NotFoundError("Access subject not found");
      }
      if (subject.status === "OFFBOARDING_IN_PROGRESS") {
        throw new StateTransitionError("Cannot activate offboarding subject");
      }
      return applyRollup(store, subject, actor, triggerEntryId, new Date());
    },
  };
}
