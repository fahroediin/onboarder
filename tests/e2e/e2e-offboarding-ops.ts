import { resolveOffboardEntryTransition } from "../../src/server/features/jobs/boss.repo.helpers.ts";
import { shouldScheduleEntryRevocation } from "../../src/server/features/offboarding/offboarding.repo.helpers.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  OffboardSubjectResult,
} from "../../src/server/features/offboarding/offboarding.repo.ts";
import { StateTransitionError } from "../../src/server/shared/errors.ts";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine.ts";
import type { ActorContext } from "../../src/server/shared/types.ts";
import type { E2eStore } from "./e2e-store.ts";

export function listSubjectEntries(
  store: E2eStore,
  orgId: string,
  subjectId: string,
): AccessLedgerEntryRecord[] {
  return [...store.entriesById.values()]
    .filter((e) => e.organizationId === orgId && e.subjectId === subjectId)
    .sort((a, b) => a.stage - b.stage || a.provider.localeCompare(b.provider));
}

function applyImmediateOffboard(
  store: E2eStore,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
): OffboardSubjectResult {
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
  for (const entry of listSubjectEntries(
    store,
    subject.organizationId,
    subject.id,
  )) {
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
  if (
    resolveSubjectRollupTransition(updatedSubject.status, finalEntries) ===
    "OFFBOARDED"
  ) {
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

function applyScheduledOffboard(
  store: E2eStore,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
): OffboardSubjectResult {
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

  for (const entry of listSubjectEntries(
    store,
    subject.organizationId,
    subject.id,
  )) {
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

export function applyOffboard(
  store: E2eStore,
  subject: AccessSubjectRecord,
  effectiveAt: Date,
  now: Date,
  actor: ActorContext,
  forceImmediate = false,
): OffboardSubjectResult {
  if (forceImmediate || effectiveAt.getTime() <= now.getTime()) {
    return applyImmediateOffboard(store, subject, effectiveAt, now, actor);
  }
  return applyScheduledOffboard(store, subject, effectiveAt, now, actor);
}
