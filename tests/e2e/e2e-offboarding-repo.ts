import { randomUUID } from "node:crypto";
import {
  buildMonitoringItems,
  resolveBatchSubjectsOrThrow,
} from "../../src/server/features/offboarding/offboarding.repo.helpers.ts";
import {
  replayBatchOffboardIdempotency,
  replaySingleOffboardIdempotency,
  type AccessLedgerEntryRecord,
  type OffboardingRepo,
} from "../../src/server/features/offboarding/offboarding.repo.ts";
import { NotFoundError } from "../../src/server/shared/errors.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine.ts";
import { applyOffboard, listSubjectEntries } from "./e2e-offboarding-ops.ts";
import { withStoreLock, type E2eStore } from "./e2e-store.ts";

function restoreMap<K, V>(target: Map<K, V>, snapshot: Map<K, V>): void {
  target.clear();
  for (const [k, v] of snapshot.entries()) {
    target.set(k, v);
  }
}

export function createMemoryOffboardingRepo(store: E2eStore): OffboardingRepo {
  const idemKey = (orgId: string, endpoint: string, key: string) =>
    `${orgId}:${endpoint}:${key}`;

  return {
    async findIdempotency(orgId, endpoint, key) {
      return store.idempotencyByKey.get(idemKey(orgId, endpoint, key)) ?? null;
    },

    async listActiveSubjectsForMatching(orgId) {
      return [...store.subjectsById.values()].filter(
        (s) => s.organizationId === orgId && s.status !== "OFFBOARDED",
      );
    },

    async triggerOffboardAtomic(input) {
      return withStoreLock(store, `org:${input.organizationId}`, async () => {
        if (input.idempotency) {
          const hit = store.idempotencyByKey.get(
            idemKey(
              input.organizationId,
              input.idempotency.endpoint,
              input.idempotency.key,
            ),
          );
          if (hit) {
            return replaySingleOffboardIdempotency(
              hit,
              input.idempotency.requestHash,
            );
          }
        }
        const subject = store.subjectsById.get(input.subjectId);
        if (!subject || subject.organizationId !== input.organizationId) {
          throw new NotFoundError("Access subject not found");
        }
        const result = applyOffboard(
          store,
          subject,
          input.effectiveAt,
          input.now,
          input.actor,
        );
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
              responseStatus: 200,
              responseBody: {
                subject: result.subject,
                ledgerEntries: result.ledgerEntries,
              },
              createdAt: input.now,
            },
          );
        }
        return result;
      });
    },

    async triggerBatchOffboardAtomic(input) {
      return withStoreLock(store, `org:${input.organizationId}`, async () => {
        if (input.idempotency) {
          const hit = store.idempotencyByKey.get(
            idemKey(
              input.organizationId,
              input.idempotency.endpoint,
              input.idempotency.key,
            ),
          );
          if (hit) {
            return replayBatchOffboardIdempotency(
              hit,
              input.idempotency.requestHash,
            );
          }
        }
        const active = await this.listActiveSubjectsForMatching(
          input.organizationId,
        );
        const resolved = resolveBatchSubjectsOrThrow(active, input.items);
        const subjectsSnapshot = new Map(store.subjectsById);
        const entriesSnapshot = new Map(store.entriesById);
        try {
          const items = resolved.map((item) =>
            applyOffboard(
              store,
              item.subject,
              item.effectiveAt,
              input.now,
              input.actor,
            ),
          );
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
                responseStatus: 200,
                responseBody: {
                  items: items.map((r) => ({
                    subject: r.subject,
                    ledgerEntries: r.ledgerEntries,
                  })),
                },
                createdAt: input.now,
              },
            );
          }
          return { items, replayed: false, statusCode: 200 };
        } catch (err) {
          restoreMap(store.subjectsById, subjectsSnapshot);
          restoreMap(store.entriesById, entriesSnapshot);
          throw err;
        }
      });
    },

    async cancelScheduledOffboardAtomic(orgId, subjectId, actor, now) {
      const subject = store.subjectsById.get(subjectId);
      if (!subject || subject.organizationId !== orgId) {
        throw new NotFoundError("Access subject not found");
      }
      transitionSubjectStatus(subject.status, "ACTIVE", {
        actorRole: actor.actorRole,
      });
      const updatedSubject = {
        ...subject,
        status: "ACTIVE" as const,
        offboardEffectiveAt: null,
        updatedAt: now,
      };
      store.subjectsById.set(subjectId, updatedSubject);
      for (const entry of listSubjectEntries(store, orgId, subjectId)) {
        if (entry.status !== "REVOCATION_SCHEDULED") continue;
        const nextStatus = transitionLedgerStatus(entry.status, "PROVISIONED", {
          actorRole: actor.actorRole,
        });
        store.entriesById.set(entry.id, {
          ...entry,
          status: nextStatus,
          updatedBy: actor.actorId,
          updatedAt: now,
        });
      }
      return {
        subject: updatedSubject,
        ledgerEntries: listSubjectEntries(store, orgId, subjectId),
        previousJobId: subject.offboardJobId,
      };
    },

    async activateScheduledOffboardAtomic(orgId, subjectId, now) {
      const subject = store.subjectsById.get(subjectId);
      if (
        !subject ||
        subject.organizationId !== orgId ||
        subject.status !== "OFFBOARDING_SCHEDULED"
      ) {
        return { executed: false, hasAutoRevocations: false };
      }
      const res = applyOffboard(
        store,
        subject,
        subject.offboardEffectiveAt ?? now,
        now,
        { actorType: "SYSTEM", actorId: null, actorRole: "SYSTEM" },
        true,
      );
      return { executed: true, hasAutoRevocations: res.hasAutoRevocations };
    },

    async listMonitoring(orgId, slaHours, now) {
      const subjects = [...store.subjectsById.values()].filter(
        (s) =>
          s.organizationId === orgId &&
          (s.status === "OFFBOARDING_SCHEDULED" ||
            s.status === "OFFBOARDING_IN_PROGRESS" ||
            s.status === "OFFBOARDED"),
      );
      const map = new Map<string, AccessLedgerEntryRecord[]>();
      for (const s of subjects) {
        map.set(s.id, listSubjectEntries(store, orgId, s.id));
      }
      return buildMonitoringItems(subjects, map, slaHours, now);
    },

    async listOverdueSlaCandidates() {
      return [];
    },

    async recordSlaReminderSent() {},
  };
}
