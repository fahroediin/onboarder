import { randomUUID } from "node:crypto";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  OnboardingRepo,
  TriggerEpisodeInput,
} from "../../src/server/features/onboarding/onboarding.repo.ts";
import type { ParsedListSubjectsFilters } from "../../src/server/features/onboarding/onboarding.schemas.ts";
import {
  ConflictError,
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors.ts";
import type { E2eStore } from "./e2e-store.ts";

export function entriesFor(
  store: E2eStore,
  orgId: string,
  subjectId: string,
): AccessLedgerEntryRecord[] {
  return [...store.entriesById.values()]
    .filter((e) => e.organizationId === orgId && e.subjectId === subjectId)
    .sort((a, b) => a.stage - b.stage || a.provider.localeCompare(b.provider));
}

export function matchesFilter(
  subject: AccessSubjectRecord,
  orgId: string,
  filters: ParsedListSubjectsFilters,
): boolean {
  if (subject.organizationId !== orgId) return false;
  if (filters.status && subject.status !== filters.status) return false;
  if (filters.division && subject.division !== filters.division) return false;
  if (!filters.search) return true;
  const q = filters.search.toLowerCase();
  return [
    subject.fullName,
    subject.companyEmail ?? "",
    subject.personalEmail ?? "",
    subject.externalSubjectKey ?? "",
  ]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

export function buildEpisode(
  input: TriggerEpisodeInput,
  now: Date,
): { subject: AccessSubjectRecord; ledgerEntries: AccessLedgerEntryRecord[] } {
  const subject: AccessSubjectRecord = {
    id: randomUUID(),
    organizationId: input.organizationId,
    externalSubjectKey: input.normalized.externalSubjectKey,
    fullName: input.normalized.fullName,
    personalEmail: input.normalized.personalEmail,
    companyEmail: input.normalized.companyEmail,
    googleAccountEmail: input.normalized.googleAccountEmail,
    githubUsername: input.normalized.githubUsername,
    division: input.normalized.division,
    roleCode: input.normalized.roleCode,
    status: input.initialSubjectStatus,
    offboardEffectiveAt: null,
    offboardJobId: null,
    slaReminderSentAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const ledgerEntries = input.plannedEntries.map((entry) => ({
    id: randomUUID(),
    subjectId: subject.id,
    organizationId: input.organizationId,
    provider: entry.provider,
    executionMode: entry.executionMode,
    stage: entry.stage,
    targetResource: entry.targetResource,
    externalIdentifier: null,
    status: entry.status,
    evidenceNote: null,
    lastError: null,
    provisionedAt: null,
    revokedAt: null,
    updatedBy: input.actor.actorId,
    createdAt: now,
    updatedAt: now,
  }));
  return { subject, ledgerEntries };
}

export function assertNoActiveKeyCollision(
  store: E2eStore,
  orgId: string,
  externalSubjectKey: string | null,
): void {
  if (externalSubjectKey === null) return;
  for (const subject of store.subjectsById.values()) {
    if (
      subject.organizationId === orgId &&
      subject.externalSubjectKey === externalSubjectKey &&
      subject.status !== "OFFBOARDED"
    ) {
      throw new ConflictError(
        "An active episode already exists for externalSubjectKey",
      );
    }
  }
}

export function updateMemorySubjectProfile(
  store: E2eStore,
  organizationId: string,
  subjectId: string,
  patch: Parameters<OnboardingRepo["updateSubjectProfileAtomic"]>[2],
  actor: Parameters<OnboardingRepo["updateSubjectProfileAtomic"]>[3],
): AccessSubjectRecord {
  const existing = store.subjectsById.get(subjectId);
  if (!existing || existing.organizationId !== organizationId) {
    throw new NotFoundError("Onboarding subject not found");
  }
  if (existing.status === "OFFBOARDED") {
    throw new StateTransitionError(
      "Cannot update profile of an OFFBOARDED subject",
    );
  }
  const now = new Date();
  const updatedFields: string[] = [];
  if (patch.googleAccountEmail !== undefined) {
    updatedFields.push("googleAccountEmail");
  }
  if (patch.githubUsername !== undefined) {
    updatedFields.push("githubUsername");
  }
  if (patch.personalEmail !== undefined) {
    updatedFields.push("personalEmail");
  }
  const updated: AccessSubjectRecord = {
    ...existing,
    googleAccountEmail:
      patch.googleAccountEmail !== undefined
        ? patch.googleAccountEmail
        : existing.googleAccountEmail,
    githubUsername:
      patch.githubUsername !== undefined
        ? patch.githubUsername
        : existing.githubUsername,
    personalEmail:
      patch.personalEmail !== undefined
        ? patch.personalEmail
        : existing.personalEmail,
    updatedAt: now,
  };
  store.subjectsById.set(updated.id, updated);
  store.audits.push({
    id: randomUUID(),
    organizationId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action: "onboarding.subject_updated",
    entityType: "ACCESS_SUBJECT",
    entityId: updated.id,
    metadata: { updatedFields },
    createdAt: now,
  });
  return updated;
}
