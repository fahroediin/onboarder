import { randomUUID } from "node:crypto";
import {
  replayFromIdempotencyRecord,
  type AccessLedgerEntryRecord,
  type AccessSubjectRecord,
  type OnboardingRepo,
} from "../../src/server/features/onboarding/onboarding.repo.ts";
import { NotFoundError } from "../../src/server/shared/errors.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine.ts";
import {
  assertNoActiveKeyCollision,
  buildEpisode,
  entriesFor,
  matchesFilter,
  updateMemorySubjectProfile,
} from "./e2e-onboarding-ops.ts";
import { withStoreLock, type E2eStore } from "./e2e-store.ts";

export function createMemoryOnboardingRepo(store: E2eStore): OnboardingRepo {
  const idemKey = (orgId: string, endpoint: string, key: string) =>
    `${orgId}:${endpoint}:${key}`;

  return {
    async createEpisodeAtomic(input) {
      if (input.idempotency) {
        const hit = store.idempotencyByKey.get(
          idemKey(
            input.organizationId,
            input.idempotency.endpoint,
            input.idempotency.key,
          ),
        );
        if (hit) {
          return replayFromIdempotencyRecord(
            hit,
            input.idempotency.requestHash,
          );
        }
      }

      assertNoActiveKeyCollision(
        store,
        input.organizationId,
        input.normalized.externalSubjectKey,
      );

      const now = new Date();
      const { subject, ledgerEntries } = buildEpisode(input, now);
      store.subjectsById.set(subject.id, subject);
      for (const entry of ledgerEntries) {
        store.entriesById.set(entry.id, entry);
      }

      store.audits.push({
        id: randomUUID(),
        organizationId: input.organizationId,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        action: "onboarding.triggered",
        entityType: "ACCESS_SUBJECT",
        entityId: subject.id,
        metadata: { initialStatus: subject.status },
        createdAt: now,
      });

      if (input.idempotency) {
        store.idempotencyByKey.set(
          idemKey(
            input.organizationId,
            input.idempotency.endpoint,
            input.idempotency.key,
          ),
          {
            id: randomUUID(),
            organizationId: input.organizationId,
            endpoint: input.idempotency.endpoint,
            key: input.idempotency.key,
            requestHash: input.idempotency.requestHash,
            responseStatus: 201,
            responseBody: { subject, ledgerEntries },
            createdAt: now,
          },
        );
      }
      return { subject, ledgerEntries, replayed: false, statusCode: 201 };
    },

    async transitionToStageTwoAtomic(input) {
      return withStoreLock(store, input.subjectId, async () => {
        const existing = store.subjectsById.get(input.subjectId);
        if (!existing || existing.organizationId !== input.organizationId) {
          throw new NotFoundError("Onboarding subject not found");
        }
        if (existing.status !== "ONBOARDING_STAGE_1") {
          if (existing.status !== "ONBOARDING_STAGE_2") {
            transitionSubjectStatus(existing.status, "ONBOARDING_STAGE_2", {
              actorRole: input.actor.actorRole,
            });
          }
          return {
            subject: existing,
            ledgerEntries: entriesFor(
              store,
              input.organizationId,
              input.subjectId,
            ),
            advanced: false,
          };
        }

        const now = new Date();
        const updated: AccessSubjectRecord = {
          ...existing,
          status: "ONBOARDING_STAGE_2",
          companyEmail: input.companyEmail,
          updatedAt: now,
        };
        store.subjectsById.set(updated.id, updated);

        const nextStatus = transitionLedgerStatus(
          "PENDING_PREREQUISITE",
          "PENDING_EXECUTION",
          { actorRole: input.actor.actorRole },
        );
        for (const entry of store.entriesById.values()) {
          if (
            entry.organizationId === input.organizationId &&
            entry.subjectId === input.subjectId &&
            entry.status === "PENDING_PREREQUISITE"
          ) {
            store.entriesById.set(entry.id, {
              ...entry,
              status: nextStatus,
              updatedBy: input.actor.actorId,
              updatedAt: now,
            });
          }
        }
        store.audits.push({
          id: randomUUID(),
          organizationId: input.organizationId,
          actorType: input.actor.actorType,
          actorId: input.actor.actorId,
          action: "onboarding.stage_two_advanced",
          entityType: "ACCESS_SUBJECT",
          entityId: updated.id,
          metadata: { companyEmail: input.companyEmail },
          createdAt: now,
        });
        return {
          subject: updated,
          ledgerEntries: entriesFor(
            store,
            input.organizationId,
            input.subjectId,
          ),
          advanced: true,
        };
      });
    },

    async listSubjects(organizationId, filters) {
      return [...store.subjectsById.values()]
        .filter((s) => matchesFilter(s, organizationId, filters))
        .slice(filters.offset, filters.offset + filters.limit);
    },

    async getSubjectDetail(orgId, subjectId) {
      const subject = store.subjectsById.get(subjectId);
      if (!subject || subject.organizationId !== orgId) return null;
      return {
        subject,
        ledgerEntries: entriesFor(store, orgId, subjectId),
        auditLogs: store.audits.filter(
          (a) => a.organizationId === orgId && a.entityId === subjectId,
        ),
      };
    },

    async retryLedgerEntryAtomic(input) {
      return withStoreLock(store, `entry:${input.entryId}`, async () => {
        const current = store.entriesById.get(input.entryId);
        if (!current || current.organizationId !== input.organizationId) {
          return null;
        }
        const nextStatus = input.resolveNextStatus(current.status);
        const updatedEntry: AccessLedgerEntryRecord = {
          ...current,
          status: nextStatus,
          lastError: null,
          updatedBy: input.actor.actorId,
          updatedAt: new Date(),
        };
        store.entriesById.set(updatedEntry.id, updatedEntry);
        const subject = store.subjectsById.get(current.subjectId);
        return subject ? { entry: updatedEntry, subject } : null;
      });
    },

    async updateSubjectProfileAtomic(orgId, subjectId, patch, actor) {
      return withStoreLock(store, subjectId, async () =>
        updateMemorySubjectProfile(store, orgId, subjectId, patch, actor),
      );
    },
  };
}
