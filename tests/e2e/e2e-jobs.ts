import type { AdapterRegistry } from "../../src/server/features/connectors/registry.ts";
import {
  runMultiEntryRevocationBatch,
  runStageTwoProvisionBatch,
} from "../../src/server/features/jobs/boss.handlers.ts";
import { resolveOffboardEntryTransition } from "../../src/server/features/jobs/boss.repo.helpers.ts";
import type { JobsRepo } from "../../src/server/features/jobs/boss.repo.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "../../src/server/features/onboarding/onboarding.repo.types.ts";
import type { TemplatesService } from "../../src/server/features/templates/templates.service.ts";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine.ts";
import type { JobScheduler } from "../../src/server/shared/types.ts";
import type { E2eStore } from "./e2e-store.ts";

function listEntries(
  store: E2eStore,
  orgId: string,
  subjectId: string,
): AccessLedgerEntryRecord[] {
  return [...store.entriesById.values()]
    .filter((e) => e.organizationId === orgId && e.subjectId === subjectId)
    .sort((a, b) => a.stage - b.stage || a.provider.localeCompare(b.provider));
}

function rollupSubject(
  store: E2eStore,
  subject: AccessSubjectRecord,
  now: Date,
): void {
  const entries = listEntries(store, subject.organizationId, subject.id);
  const next = resolveSubjectRollupTransition(subject.status, entries);
  if (!next) return;
  const updated = transitionSubjectStatus(subject.status, next, {
    actorRole: "SYSTEM",
    allRequiredProvisioned: next === "ACTIVE",
    allEntriesRevoked: next === "OFFBOARDED",
  });
  store.subjectsById.set(subject.id, {
    ...subject,
    status: updated,
    updatedAt: now,
  });
}

/**
 * Creates an in-memory `JobsRepo` over `E2eStore` for Stage 2 and revocation worker handlers.
 */
export function createInMemoryJobsRepo(store: E2eStore): JobsRepo {
  return {
    async findSubject(orgId, subjectId) {
      const s = store.subjectsById.get(subjectId);
      return s && s.organizationId === orgId ? s : null;
    },

    async listSubjectEntries(orgId, subjectId) {
      return listEntries(store, orgId, subjectId);
    },

    async findEntryAndSubject(orgId, entryId) {
      const entry = store.entriesById.get(entryId);
      if (!entry || entry.organizationId !== orgId) return null;
      const subject = store.subjectsById.get(entry.subjectId);
      return subject ? { entry, subject } : null;
    },

    async setSubjectOffboardJobId(orgId, subjectId, jobId) {
      const s = store.subjectsById.get(subjectId);
      if (s && s.organizationId === orgId) {
        store.subjectsById.set(subjectId, { ...s, offboardJobId: jobId });
      }
    },

    async getSubjectOffboardJobId(orgId, subjectId) {
      const s = store.subjectsById.get(subjectId);
      return s && s.organizationId === orgId ? s.offboardJobId : null;
    },

    async applyProvisionOutcome(input) {
      const entry = store.entriesById.get(input.entryId);
      const subject = entry ? store.subjectsById.get(entry.subjectId) : null;
      if (!entry || !subject || entry.status !== "PENDING_EXECUTION") return;
      const now = new Date();
      if (input.outcome.kind === "MANUAL_TASK") {
        store.entriesById.set(entry.id, {
          ...entry,
          executionMode: "MANUAL_TASK",
          updatedAt: now,
        });
        return;
      }
      if (input.outcome.kind === "PROVISIONED") {
        const nextStatus = transitionLedgerStatus(entry.status, "PROVISIONED", {
          actorRole: "SYSTEM",
        });
        store.entriesById.set(entry.id, {
          ...entry,
          status: nextStatus,
          externalIdentifier: input.outcome.externalIdentifier,
          evidenceNote: input.outcome.evidenceNote ?? entry.evidenceNote,
          lastError: null,
          provisionedAt: now,
          updatedAt: now,
        });
        rollupSubject(store, subject, now);
        return;
      }
      const failStatus = transitionLedgerStatus(entry.status, "FAILED", {
        actorRole: "SYSTEM",
      });
      store.entriesById.set(entry.id, {
        ...entry,
        status: failStatus,
        lastError: input.outcome.errorMessage,
        updatedAt: now,
      });
    },

    async applyExecuteOffboard(orgId, subjectId) {
      const subject = store.subjectsById.get(subjectId);
      if (
        !subject ||
        subject.organizationId !== orgId ||
        subject.status !== "OFFBOARDING_SCHEDULED"
      ) {
        return { executed: false, hasAutoRevocations: false };
      }
      const now = new Date();
      const nextStatus = transitionSubjectStatus(
        subject.status,
        "OFFBOARDING_IN_PROGRESS",
        { actorRole: "SYSTEM" },
      );
      const updatedSubject: AccessSubjectRecord = {
        ...subject,
        status: nextStatus,
        offboardJobId: null,
        updatedAt: now,
      };
      store.subjectsById.set(subject.id, updatedSubject);

      let hasAutoRevocations = false;
      for (const entry of listEntries(store, orgId, subjectId)) {
        const plan = resolveOffboardEntryTransition(entry, now);
        if (!plan) continue;
        store.entriesById.set(entry.id, {
          ...entry,
          status: plan.nextStatus,
          revokedAt: plan.revokedAt,
          updatedAt: now,
        });
        if (plan.hasAutoRevocation) hasAutoRevocations = true;
      }
      rollupSubject(store, updatedSubject, now);
      return { executed: true, hasAutoRevocations };
    },

    async applyRevocationOutcome(input) {
      const entry = store.entriesById.get(input.entryId);
      const subject = entry ? store.subjectsById.get(entry.subjectId) : null;
      if (!entry || !subject || entry.status !== "REVOCATION_PENDING") return;
      const now = new Date();
      if (input.outcome.kind === "MANUAL_TASK") {
        store.entriesById.set(entry.id, {
          ...entry,
          executionMode: "MANUAL_TASK",
          updatedAt: now,
        });
        return;
      }
      if (input.outcome.kind === "REVOKED") {
        const nextStatus = transitionLedgerStatus(entry.status, "REVOKED", {
          actorRole: "SYSTEM",
        });
        store.entriesById.set(entry.id, {
          ...entry,
          status: nextStatus,
          revokedAt: now,
          evidenceNote: input.outcome.evidenceNote ?? entry.evidenceNote,
          lastError: null,
          updatedAt: now,
        });
        rollupSubject(store, subject, now);
        return;
      }
      const failStatus = transitionLedgerStatus(
        entry.status,
        "REVOCATION_FAILED",
        { actorRole: "SYSTEM" },
      );
      store.entriesById.set(entry.id, {
        ...entry,
        status: failStatus,
        lastError: input.outcome.errorMessage,
        updatedAt: now,
      });
    },
  };
}

/**
 * Creates a synchronous in-process `JobScheduler` that immediately executes Stage 2 and auto-revocations.
 */
export function createSyncJobScheduler(deps: {
  jobsRepo: JobsRepo;
  templatesService: Pick<TemplatesService, "getByDivisionRole">;
  adapterRegistry: AdapterRegistry;
}): JobScheduler {
  return {
    async enqueueStageTwo(organizationId, subjectId) {
      const subject = await deps.jobsRepo.findSubject(
        organizationId,
        subjectId,
      );
      if (!subject || subject.status !== "ONBOARDING_STAGE_2") return;
      const entries = await deps.jobsRepo.listSubjectEntries(
        organizationId,
        subjectId,
      );
      await runStageTwoProvisionBatch(deps, subject, entries, true);
    },

    async scheduleOffboard(organizationId, subjectId) {
      await deps.jobsRepo.setSubjectOffboardJobId(
        organizationId,
        subjectId,
        `sync-job:${subjectId}`,
      );
    },

    async cancelScheduledOffboard(organizationId, subjectId) {
      await deps.jobsRepo.setSubjectOffboardJobId(
        organizationId,
        subjectId,
        null,
      );
    },

    async enqueueRevocations(organizationId, subjectId) {
      const subject = await deps.jobsRepo.findSubject(
        organizationId,
        subjectId,
      );
      if (!subject) return;
      const entries = await deps.jobsRepo.listSubjectEntries(
        organizationId,
        subjectId,
      );
      await runMultiEntryRevocationBatch(deps, subject, entries, true);
    },
  };
}
