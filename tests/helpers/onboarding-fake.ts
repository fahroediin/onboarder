import { randomUUID } from "node:crypto";
import {
  replayFromIdempotencyRecord,
  type AccessLedgerEntryRecord,
  type AccessSubjectRecord,
  type AdvanceStageTwoInput,
  type AdvanceStageTwoResult,
  type IdempotencyKeyRecord,
  type OnboardingRepo,
  type RetryLedgerEntryResult,
  type SubjectDetail,
  type TriggerEpisodeInput,
  type TriggerEpisodeResult,
} from "../../src/server/features/onboarding/onboarding.repo";
import type { ParsedListSubjectsFilters } from "../../src/server/features/onboarding/onboarding.schemas";
import {
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine";
import type {
  LedgerStatus,
  SubjectStatus,
} from "../../src/server/shared/types";
import {
  assertNoActiveKeyInStore,
  buildFakeEpisodeRecords,
  createFakeLedgerStore,
  listStoreEntries,
  matchesSubjectFilter,
  saveFakeIdempotency,
  updateFakeSubjectProfile,
  withStoreLock,
  type FakeLedgerStore,
} from "./onboarding-records";

/**
 * In-memory OnboardingRepo fake enforcing active externalSubjectKey uniqueness,
 * idempotency replay, and atomic Stage 1 -> Stage 2 transitions.
 */
export class InMemoryOnboardingRepo implements OnboardingRepo {
  private readonly store: FakeLedgerStore;
  private readonly subjectsById: FakeLedgerStore["subjectsById"];
  private readonly entriesById: FakeLedgerStore["entriesById"];
  private readonly idempotencyByKey: FakeLedgerStore["idempotencyByKey"];
  private readonly audits: FakeLedgerStore["audits"];

  constructor(store: FakeLedgerStore = createFakeLedgerStore()) {
    this.store = store;
    this.subjectsById = store.subjectsById;
    this.entriesById = store.entriesById;
    this.idempotencyByKey = store.idempotencyByKey;
    this.audits = store.audits;
  }

  private idempotencyHit(
    orgId: string,
    endpoint: string,
    key: string,
  ): IdempotencyKeyRecord | undefined {
    return this.idempotencyByKey.get(`${orgId}:${endpoint}:${key}`);
  }

  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    return withStoreLock(this.store, key, fn);
  }

  private entriesFor(
    orgId: string,
    subjectId: string,
  ): AccessLedgerEntryRecord[] {
    return listStoreEntries(this.store, orgId, subjectId);
  }

  setSubjectStatusForTest(
    orgId: string,
    subjectId: string,
    status: SubjectStatus,
  ): void {
    const s = this.subjectsById.get(subjectId);
    if (!s || s.organizationId !== orgId) throw new Error("Subject not found");
    this.subjectsById.set(subjectId, { ...s, status, updatedAt: new Date() });
  }

  setEntryStatusForTest(
    orgId: string,
    entryId: string,
    status: LedgerStatus,
    lastError: string | null = null,
  ): void {
    const e = this.entriesById.get(entryId);
    if (!e || e.organizationId !== orgId) throw new Error("Entry not found");
    this.entriesById.set(entryId, {
      ...e,
      status,
      lastError,
      updatedAt: new Date(),
    });
  }

  async createEpisodeAtomic(
    input: TriggerEpisodeInput,
  ): Promise<TriggerEpisodeResult> {
    if (input.idempotency) {
      const hit = this.idempotencyHit(
        input.organizationId,
        input.idempotency.endpoint,
        input.idempotency.key,
      );
      if (hit)
        return replayFromIdempotencyRecord(hit, input.idempotency.requestHash);
    }

    assertNoActiveKeyInStore(
      this.store,
      input.organizationId,
      input.normalized.externalSubjectKey,
    );

    const now = new Date();
    const { subject, ledgerEntries } = buildFakeEpisodeRecords(input, now);
    this.subjectsById.set(subject.id, subject);
    for (const entry of ledgerEntries) {
      this.entriesById.set(entry.id, entry);
    }

    this.audits.push({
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

    saveFakeIdempotency(this.store, input, subject, ledgerEntries, now);
    return { subject, ledgerEntries, replayed: false, statusCode: 201 };
  }

  async transitionToStageTwoAtomic(
    input: AdvanceStageTwoInput,
  ): Promise<AdvanceStageTwoResult> {
    return this.withLock(input.subjectId, async () => {
      await Promise.resolve();
      const existing = this.subjectsById.get(input.subjectId);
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
          ledgerEntries: this.entriesFor(input.organizationId, input.subjectId),
          advanced: false,
        };
      }

      const now = new Date();
      const updatedSubject: AccessSubjectRecord = {
        ...existing,
        status: "ONBOARDING_STAGE_2",
        companyEmail: input.companyEmail,
        updatedAt: now,
      };
      this.subjectsById.set(updatedSubject.id, updatedSubject);

      const nextStatus = transitionLedgerStatus(
        "PENDING_PREREQUISITE",
        "PENDING_EXECUTION",
        { actorRole: input.actor.actorRole },
      );
      for (const e of this.entriesById.values()) {
        if (
          e.organizationId === input.organizationId &&
          e.subjectId === input.subjectId &&
          e.status === "PENDING_PREREQUISITE"
        ) {
          this.entriesById.set(e.id, {
            ...e,
            status: nextStatus,
            updatedBy: input.actor.actorId,
            updatedAt: now,
          });
        }
      }
      this.audits.push({
        id: randomUUID(),
        organizationId: input.organizationId,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        action: "onboarding.stage_two_advanced",
        entityType: "ACCESS_SUBJECT",
        entityId: updatedSubject.id,
        metadata: { companyEmail: input.companyEmail },
        createdAt: now,
      });
      return {
        subject: updatedSubject,
        ledgerEntries: this.entriesFor(input.organizationId, input.subjectId),
        advanced: true,
      };
    });
  }

  async listSubjects(
    organizationId: string,
    filters: ParsedListSubjectsFilters,
  ): Promise<AccessSubjectRecord[]> {
    return [...this.subjectsById.values()]
      .filter((s) => matchesSubjectFilter(s, organizationId, filters))
      .slice(filters.offset, filters.offset + filters.limit);
  }

  async getSubjectDetail(
    orgId: string,
    subjectId: string,
  ): Promise<SubjectDetail | null> {
    const subject = this.subjectsById.get(subjectId);
    if (!subject || subject.organizationId !== orgId) return null;
    return {
      subject,
      ledgerEntries: this.entriesFor(orgId, subjectId),
      auditLogs: this.audits.filter(
        (a) => a.organizationId === orgId && a.entityId === subjectId,
      ),
    };
  }

  async retryLedgerEntryAtomic(input: {
    organizationId: string;
    entryId: string;
    actor: TriggerEpisodeInput["actor"];
    resolveNextStatus: (current: LedgerStatus) => LedgerStatus;
  }): Promise<RetryLedgerEntryResult | null> {
    const initial = this.entriesById.get(input.entryId);
    if (!initial || initial.organizationId !== input.organizationId)
      return null;
    const nextStatus = input.resolveNextStatus(initial.status);
    await Promise.resolve();
    return this.withLock(`entry:${input.entryId}`, async () => {
      const latest = this.entriesById.get(input.entryId);
      if (!latest || latest.organizationId !== input.organizationId)
        return null;
      if (latest.status !== initial.status) {
        throw new StateTransitionError(
          "Ledger entry status changed concurrently; retry aborted",
        );
      }
      const updatedEntry: AccessLedgerEntryRecord = {
        ...latest,
        status: nextStatus,
        lastError: null,
        updatedBy: input.actor.actorId,
        updatedAt: new Date(),
      };
      this.entriesById.set(updatedEntry.id, updatedEntry);
      const subject = this.subjectsById.get(latest.subjectId);
      if (!subject || subject.organizationId !== input.organizationId) {
        return null;
      }
      return { entry: updatedEntry, subject };
    });
  }

  async updateSubjectProfileAtomic(
    organizationId: string,
    subjectId: string,
    patch: Parameters<OnboardingRepo["updateSubjectProfileAtomic"]>[2],
    actor: Parameters<OnboardingRepo["updateSubjectProfileAtomic"]>[3],
  ): Promise<AccessSubjectRecord> {
    return this.withLock(subjectId, async () =>
      updateFakeSubjectProfile(
        this.store,
        organizationId,
        subjectId,
        patch,
        actor,
      ),
    );
  }
}
