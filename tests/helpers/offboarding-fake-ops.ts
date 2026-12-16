import { randomUUID } from "node:crypto";
import { resolveOffboardEntryTransition } from "../../src/server/features/jobs/boss.repo.helpers";
import { shouldScheduleEntryRevocation } from "../../src/server/features/offboarding/offboarding.repo.helpers";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  CancelOffboardResult,
  OffboardSubjectResult,
  RecordSlaReminderInput,
} from "../../src/server/features/offboarding/offboarding.repo";
import {
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine";
import type { ActorContext } from "../../src/server/shared/types";
import type { FakeLedgerStore } from "./onboarding-records";

export function listSubjectEntries(
  store: FakeLedgerStore,
  orgId: string,
  subjectId: string,
): AccessLedgerEntryRecord[] {
  return [...store.entriesById.values()].filter(
    (e) => e.organizationId === orgId && e.subjectId === subjectId,
  );
}

export function applyFakeOffboard(
  store: FakeLedgerStore,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
  forceImmediate = false,
): OffboardSubjectResult {
  const isImmediate = forceImmediate || effectiveAt.getTime() <= now.getTime();
  const entries = listSubjectEntries(store, subject.organizationId, subject.id);

  if (isImmediate) {
    transitionSubjectStatus(subject.status, "OFFBOARDING_IN_PROGRESS", {
      actorRole: actor.actorRole,
    });
    let updatedSubject: AccessSubjectRecord = {
      ...subject,
      status: "OFFBOARDING_IN_PROGRESS",
      offboardEffectiveAt: effectiveAt,
      offboardJobId: null,
      updatedAt: now,
    };
    store.subjectsById.set(updatedSubject.id, updatedSubject);

    let hasAutoRevocations = false;
    for (const entry of entries) {
      const plan = resolveOffboardEntryTransition(entry, now);
      if (!plan) continue;
      store.entriesById.set(entry.id, {
        ...entry,
        status: plan.nextStatus,
        revokedAt: plan.revokedAt,
        updatedBy: actor.actorId,
        updatedAt: now,
      });
      if (plan.hasAutoRevocation) hasAutoRevocations = true;
    }

    const finalEntries = listSubjectEntries(
      store,
      subject.organizationId,
      subject.id,
    );
    const rollup = resolveSubjectRollupTransition(
      updatedSubject.status,
      finalEntries,
    );
    if (rollup === "OFFBOARDED") {
      updatedSubject = {
        ...updatedSubject,
        status: "OFFBOARDED",
        updatedAt: now,
      };
      store.subjectsById.set(updatedSubject.id, updatedSubject);
    }

    return {
      subject: updatedSubject,
      ledgerEntries: finalEntries,
      mode: "IMMEDIATE",
      hasAutoRevocations,
      previousJobId: subject.offboardJobId,
      replayed: false,
      statusCode: 200,
    };
  }

  if (subject.status !== "ACTIVE") {
    throw new StateTransitionError(
      `Scheduled offboarding requires ACTIVE subject status, got ${subject.status}`,
    );
  }
  transitionSubjectStatus(subject.status, "OFFBOARDING_SCHEDULED", {
    actorRole: actor.actorRole,
  });
  const updatedSubject: AccessSubjectRecord = {
    ...subject,
    status: "OFFBOARDING_SCHEDULED",
    offboardEffectiveAt: effectiveAt,
    updatedAt: now,
  };
  store.subjectsById.set(updatedSubject.id, updatedSubject);

  for (const entry of entries) {
    if (!shouldScheduleEntryRevocation(entry.status)) continue;
    const nextStatus = transitionLedgerStatus(
      entry.status,
      "REVOCATION_SCHEDULED",
      { actorRole: actor.actorRole },
    );
    store.entriesById.set(entry.id, {
      ...entry,
      status: nextStatus,
      updatedBy: actor.actorId,
      updatedAt: now,
    });
  }

  return {
    subject: updatedSubject,
    ledgerEntries: listSubjectEntries(
      store,
      subject.organizationId,
      subject.id,
    ),
    mode: "SCHEDULED",
    hasAutoRevocations: false,
    previousJobId: subject.offboardJobId,
    replayed: false,
    statusCode: 200,
  };
}

export function cancelFakeOffboard(
  store: FakeLedgerStore,
  orgId: string,
  subjectId: string,
  actor: ActorContext,
  now: Date,
): CancelOffboardResult {
  const subject = store.subjectsById.get(subjectId);
  if (!subject || subject.organizationId !== orgId) {
    throw new NotFoundError("Access subject not found");
  }
  transitionSubjectStatus(subject.status, "ACTIVE", {
    actorRole: actor.actorRole,
  });
  const updatedSubject: AccessSubjectRecord = {
    ...subject,
    status: "ACTIVE",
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
}

export function recordFakeSlaReminder(
  store: FakeLedgerStore,
  input: RecordSlaReminderInput,
): void {
  const subject = store.subjectsById.get(input.subjectId);
  if (subject) {
    store.subjectsById.set(subject.id, {
      ...subject,
      slaReminderSentAt: input.now,
      updatedAt: input.now,
    });
  }
  store.audits.push({
    id: randomUUID(),
    organizationId: input.organizationId,
    actorType: "SYSTEM",
    actorId: null,
    action: "offboarding.sla_reminder_sent",
    entityType: "ACCESS_SUBJECT",
    entityId: input.subjectId,
    metadata: {
      slaHours: input.slaHours,
      offboardEffectiveAt: input.offboardEffectiveAt.toISOString(),
      pendingProviders: input.pendingProviders,
      recipients: input.recipients,
    },
    createdAt: input.now,
  });
}
