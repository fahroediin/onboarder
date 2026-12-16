import { randomUUID } from "node:crypto";
import {
  buildMonitoringItems,
  resolveBatchSubjectsOrThrow,
} from "../../src/server/features/offboarding/offboarding.repo.helpers";
import {
  replayBatchOffboardIdempotency,
  replaySingleOffboardIdempotency,
  type AccessLedgerEntryRecord,
  type BatchOffboardResult,
  type CancelOffboardResult,
  type OffboardingRepo,
  type OffboardSubjectResult,
  type OverdueSlaCandidate,
  type RecordSlaReminderInput,
  type TriggerBatchOffboardRepoInput,
  type TriggerOffboardRepoInput,
} from "../../src/server/features/offboarding/offboarding.repo";
import {
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import type { ActorContext } from "../../src/server/shared/types";
import {
  applyFakeOffboard,
  cancelFakeOffboard,
  listSubjectEntries,
  recordFakeSlaReminder,
} from "./offboarding-fake-ops";
import { withStoreLock, type FakeLedgerStore } from "./onboarding-records";

const MS_PER_HOUR = 3_600_000;

/**
 * In-memory OffboardingRepo fake sharing FakeLedgerStore with InMemoryOnboardingRepo.
 */
export class InMemoryOffboardingRepo implements OffboardingRepo {
  constructor(
    private readonly store: FakeLedgerStore,
    private readonly adminInfraEmailsByOrg: Map<string, string[]> = new Map(),
  ) {}

  async findIdempotency(orgId: string, endpoint: string, key: string) {
    return (
      this.store.idempotencyByKey.get(`${orgId}:${endpoint}:${key}`) ?? null
    );
  }

  async listActiveSubjectsForMatching(orgId: string) {
    return [...this.store.subjectsById.values()].filter(
      (s) => s.organizationId === orgId && s.status !== "OFFBOARDED",
    );
  }

  async triggerOffboardAtomic(
    input: TriggerOffboardRepoInput,
  ): Promise<OffboardSubjectResult> {
    return withStoreLock(
      this.store,
      `org:${input.organizationId}`,
      async () => {
        if (input.idempotency) {
          const existing = await this.findIdempotency(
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
        const subject = this.store.subjectsById.get(input.subjectId);
        if (!subject || subject.organizationId !== input.organizationId) {
          throw new NotFoundError("Access subject not found");
        }
        const result = applyFakeOffboard(
          this.store,
          subject,
          input.effectiveAt,
          input.now,
          input.actor,
        );
        if (input.idempotency) {
          this.store.idempotencyByKey.set(
            `${input.organizationId}:${input.idempotency.endpoint}:${input.idempotency.key}`,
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
      },
    );
  }

  async triggerBatchOffboardAtomic(
    input: TriggerBatchOffboardRepoInput,
  ): Promise<BatchOffboardResult> {
    return withStoreLock(
      this.store,
      `org:${input.organizationId}`,
      async () => {
        if (input.idempotency) {
          const existing = await this.findIdempotency(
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
        const activeSubjects = await this.listActiveSubjectsForMatching(
          input.organizationId,
        );
        const resolved = resolveBatchSubjectsOrThrow(
          activeSubjects,
          input.items,
        );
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
        const items = resolved.map((item) =>
          applyFakeOffboard(
            this.store,
            item.subject,
            item.effectiveAt,
            input.now,
            input.actor,
          ),
        );
        if (input.idempotency) {
          this.store.idempotencyByKey.set(
            `${input.organizationId}:${input.idempotency.endpoint}:${input.idempotency.key}`,
            {
              id: randomUUID(),
              organizationId: input.organizationId,
              endpoint: input.idempotency.endpoint,
              key: input.idempotency.key,
              requestHash: input.idempotency.requestHash,
              responseStatus: 200,
              responseBody: {
                items: items.map((i) => ({
                  subject: i.subject,
                  ledgerEntries: i.ledgerEntries,
                })),
              },
              createdAt: input.now,
            },
          );
        }
        return { items, replayed: false, statusCode: 200 };
      },
    );
  }

  async cancelScheduledOffboardAtomic(
    orgId: string,
    subjectId: string,
    actor: ActorContext,
    now: Date,
  ): Promise<CancelOffboardResult> {
    return cancelFakeOffboard(this.store, orgId, subjectId, actor, now);
  }

  async activateScheduledOffboardAtomic(
    orgId: string,
    subjectId: string,
    now: Date,
  ): Promise<{ executed: boolean; hasAutoRevocations: boolean }> {
    const subject = this.store.subjectsById.get(subjectId);
    if (!subject || subject.organizationId !== orgId) {
      return { executed: false, hasAutoRevocations: false };
    }
    if (subject.status !== "OFFBOARDING_SCHEDULED") {
      throw new StateTransitionError(
        `Cannot activate scheduled offboard from status ${subject.status}`,
      );
    }
    const res = applyFakeOffboard(
      this.store,
      subject,
      subject.offboardEffectiveAt ?? now,
      now,
      { actorType: "SYSTEM", actorId: null, actorRole: "SYSTEM" },
      true,
    );
    return { executed: true, hasAutoRevocations: res.hasAutoRevocations };
  }

  async listMonitoring(orgId: string, slaHours: number, now: Date) {
    const subjects = [...this.store.subjectsById.values()].filter(
      (s) =>
        s.organizationId === orgId &&
        (s.status === "OFFBOARDING_SCHEDULED" ||
          s.status === "OFFBOARDING_IN_PROGRESS" ||
          s.status === "OFFBOARDED"),
    );
    const map = new Map<string, AccessLedgerEntryRecord[]>();
    for (const s of subjects) {
      map.set(s.id, listSubjectEntries(this.store, orgId, s.id));
    }
    return buildMonitoringItems(subjects, map, slaHours, now);
  }

  async listOverdueSlaCandidates(
    now: Date,
    slaHours: number,
  ): Promise<OverdueSlaCandidate[]> {
    const cutoffMs = now.getTime() - slaHours * MS_PER_HOUR;
    const candidates: OverdueSlaCandidate[] = [];
    for (const subject of this.store.subjectsById.values()) {
      if (
        subject.status !== "OFFBOARDING_IN_PROGRESS" ||
        !subject.offboardEffectiveAt ||
        subject.offboardEffectiveAt.getTime() >= cutoffMs
      ) {
        continue;
      }
      candidates.push({
        subject,
        pendingEntries: listSubjectEntries(
          this.store,
          subject.organizationId,
          subject.id,
        ).filter((e) => e.status !== "REVOKED"),
        recipients:
          this.adminInfraEmailsByOrg.get(subject.organizationId) ?? [],
        recentReminderLogs: this.store.audits.filter(
          (a) =>
            a.organizationId === subject.organizationId &&
            a.entityId === subject.id &&
            a.action === "offboarding.sla_reminder_sent",
        ),
      });
    }
    return candidates;
  }

  async recordSlaReminderSent(input: RecordSlaReminderInput) {
    recordFakeSlaReminder(this.store, input);
  }
}
