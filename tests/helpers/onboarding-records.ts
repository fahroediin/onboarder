import { randomUUID } from "node:crypto";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  AuditLogRecord,
  IdempotencyKeyRecord,
  TriggerEpisodeInput,
} from "../../src/server/features/onboarding/onboarding.repo";
import type {
  ParsedListSubjectsFilters,
  SubjectProfilePatch,
} from "../../src/server/features/onboarding/onboarding.schemas";
import {
  ConflictError,
  NotFoundError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import type { ActorContext } from "../../src/server/shared/types";

export interface FakeLedgerStore {
  subjectsById: Map<string, AccessSubjectRecord>;
  entriesById: Map<string, AccessLedgerEntryRecord>;
  idempotencyByKey: Map<string, IdempotencyKeyRecord>;
  audits: AuditLogRecord[];
  locks: Map<string, Promise<void>>;
}

export function createFakeLedgerStore(): FakeLedgerStore {
  return {
    subjectsById: new Map(),
    entriesById: new Map(),
    idempotencyByKey: new Map(),
    audits: [],
    locks: new Map(),
  };
}

export async function withStoreLock<T>(
  store: FakeLedgerStore,
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = store.locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  store.locks.set(
    key,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function matchesSubjectFilter(
  s: AccessSubjectRecord,
  organizationId: string,
  filters: ParsedListSubjectsFilters,
): boolean {
  if (s.organizationId !== organizationId) return false;
  if (filters.status && s.status !== filters.status) return false;
  if (filters.division && s.division !== filters.division) return false;
  if (!filters.search) return true;
  const q = filters.search.toLowerCase();
  return [
    s.fullName,
    s.companyEmail ?? "",
    s.personalEmail ?? "",
    s.externalSubjectKey ?? "",
  ]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

export function buildFakeEpisodeRecords(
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
  const ledgerEntries = input.plannedEntries.map((p) => ({
    id: randomUUID(),
    subjectId: subject.id,
    organizationId: input.organizationId,
    provider: p.provider,
    executionMode: p.executionMode,
    stage: p.stage,
    targetResource: p.targetResource,
    externalIdentifier: null,
    status: p.status,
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

export function updateFakeSubjectProfile(
  store: FakeLedgerStore,
  organizationId: string,
  subjectId: string,
  patch: SubjectProfilePatch,
  actor: ActorContext,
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

export function assertNoActiveKeyInStore(
  store: FakeLedgerStore,
  organizationId: string,
  externalSubjectKey: string | null,
): void {
  if (externalSubjectKey === null) return;
  for (const s of store.subjectsById.values()) {
    if (
      s.organizationId === organizationId &&
      s.externalSubjectKey === externalSubjectKey &&
      s.status !== "OFFBOARDED"
    ) {
      throw new ConflictError(
        "An active episode already exists for externalSubjectKey",
      );
    }
  }
}

export function listStoreEntries(
  store: FakeLedgerStore,
  orgId: string,
  subjectId: string,
): AccessLedgerEntryRecord[] {
  return [...store.entriesById.values()]
    .filter((e) => e.organizationId === orgId && e.subjectId === subjectId)
    .sort((a, b) => a.stage - b.stage);
}

export function saveFakeIdempotency(
  store: FakeLedgerStore,
  input: TriggerEpisodeInput,
  subject: AccessSubjectRecord,
  ledgerEntries: AccessLedgerEntryRecord[],
  now: Date,
): void {
  if (!input.idempotency) return;
  store.idempotencyByKey.set(
    `${input.organizationId}:${input.idempotency.endpoint}:${input.idempotency.key}`,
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
