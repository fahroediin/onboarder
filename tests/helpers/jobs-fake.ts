import { randomUUID } from "node:crypto";
import type { AdapterRegistry } from "../../src/server/features/connectors/registry.ts";
import {
  createJobWorker,
  type BossClient,
  type BossJobWithMetadata,
  type BossWorkHandler,
} from "../../src/server/features/jobs/boss.ts";
import { resolveOffboardEntryTransition } from "../../src/server/features/jobs/boss.repo.helpers.ts";
import type {
  ApplyProvisionInput,
  ApplyRevocationInput,
  JobsRepo,
} from "../../src/server/features/jobs/boss.repo.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "../../src/server/features/onboarding/onboarding.repo.ts";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine.ts";
import type {
  ExecutionMode,
  ProviderCode,
} from "../../src/server/shared/types.ts";

export function makeFakeBossClient(): BossClient & {
  handlers: Map<string, BossWorkHandler<unknown>>;
  createdQueues: Array<{ name: string; options: unknown }>;
  schedules: Array<{ name: string; cron: string }>;
  sent: Array<{ name: string; data: object; options: unknown }>;
  sentAfter: Array<{
    name: string;
    data: object;
    options: unknown;
    date: Date;
  }>;
  cancelled: Array<{ name: string; id: string }>;
} {
  const handlers = new Map<string, BossWorkHandler<unknown>>();
  const createdQueues: Array<{ name: string; options: unknown }> = [];
  const schedules: Array<{ name: string; cron: string }> = [];
  const sent: Array<{ name: string; data: object; options: unknown }> = [];
  const sentAfter: Array<{
    name: string;
    data: object;
    options: unknown;
    date: Date;
  }> = [];
  const cancelled: Array<{ name: string; id: string }> = [];
  let installed = true;

  return {
    handlers,
    createdQueues,
    schedules,
    sent,
    sentAfter,
    cancelled,
    on: () => {},
    start: async () => {},
    stop: async () => {
      installed = false;
    },
    isInstalled: async () => installed,
    createQueue: async (name, options) => {
      createdQueues.push({ name, options });
    },
    schedule: async (name, cron) => {
      schedules.push({ name, cron });
    },
    work: async <T>(
      name: string,
      _options: unknown,
      handler: BossWorkHandler<T>,
    ) => {
      handlers.set(name, handler as BossWorkHandler<unknown>);
      return `worker-${name}`;
    },
    send: async (name, data, options) => {
      sent.push({ name, data, options });
      return randomUUID();
    },
    sendAfter: async (name, data, options, date) => {
      sentAfter.push({ name, data, options, date });
      return "offboard-job-1";
    },
    cancel: async (name, id) => {
      cancelled.push({ name, id });
    },
  };
}

export function makeMemoryJobsRepo(
  subject: AccessSubjectRecord,
  entries: AccessLedgerEntryRecord[],
): JobsRepo {
  return {
    findSubject: async (_orgId, subjectId) =>
      subject.id === subjectId ? subject : null,
    listSubjectEntries: async (_orgId, subjectId) =>
      entries.filter((e) => e.subjectId === subjectId),
    findEntryAndSubject: async (_orgId, entryId) => {
      const entry = entries.find((e) => e.id === entryId);
      return entry ? { entry, subject } : null;
    },
    setSubjectOffboardJobId: async (_orgId, _subjectId, jobId) => {
      subject.offboardJobId = jobId;
    },
    getSubjectOffboardJobId: async () => subject.offboardJobId,
    applyProvisionOutcome: async (input: ApplyProvisionInput) => {
      const entry = entries.find((e) => e.id === input.entryId);
      if (!entry) return;
      if (input.outcome.kind === "MANUAL_TASK") {
        entry.executionMode = "MANUAL_TASK";
        return;
      }
      if (input.outcome.kind === "PROVISIONED") {
        entry.status = transitionLedgerStatus(entry.status, "PROVISIONED", {
          actorRole: "SYSTEM",
        });
        entry.externalIdentifier = input.outcome.externalIdentifier;
        entry.lastError = null;
        const rollup = resolveSubjectRollupTransition(subject.status, entries);
        if (rollup === "ACTIVE") {
          subject.status = transitionSubjectStatus(subject.status, "ACTIVE", {
            actorRole: "SYSTEM",
            allRequiredProvisioned: true,
          });
        }
        return;
      }
      entry.status = transitionLedgerStatus(entry.status, "FAILED", {
        actorRole: "SYSTEM",
      });
      entry.lastError = input.outcome.errorMessage;
    },
    applyExecuteOffboard: async (orgId, subjectId) => {
      if (
        subject.organizationId !== orgId ||
        subject.id !== subjectId ||
        subject.status !== "OFFBOARDING_SCHEDULED"
      ) {
        return { executed: false, hasAutoRevocations: false };
      }
      const now = new Date();
      subject.status = transitionSubjectStatus(
        subject.status,
        "OFFBOARDING_IN_PROGRESS",
        { actorRole: "SYSTEM" },
      );
      subject.offboardJobId = null;

      let hasAutoRevocations = false;
      for (const entry of entries) {
        if (entry.subjectId !== subjectId) continue;
        const plan = resolveOffboardEntryTransition(entry, now);
        if (!plan) continue;
        entry.status = plan.nextStatus;
        entry.revokedAt = plan.revokedAt;
        if (plan.hasAutoRevocation) hasAutoRevocations = true;
      }

      const rollup = resolveSubjectRollupTransition(subject.status, entries);
      if (rollup === "OFFBOARDED") {
        subject.status = transitionSubjectStatus(subject.status, "OFFBOARDED", {
          actorRole: "SYSTEM",
          allEntriesRevoked: true,
        });
      }
      return { executed: true, hasAutoRevocations };
    },
    applyRevocationOutcome: async (input: ApplyRevocationInput) => {
      const entry = entries.find((e) => e.id === input.entryId);
      if (!entry) return;
      if (input.outcome.kind === "REVOKED") {
        entry.status = transitionLedgerStatus(entry.status, "REVOKED", {
          actorRole: "SYSTEM",
        });
        entry.lastError = null;
        const rollup = resolveSubjectRollupTransition(subject.status, entries);
        if (rollup === "OFFBOARDED") {
          subject.status = transitionSubjectStatus(
            subject.status,
            "OFFBOARDED",
            {
              actorRole: "SYSTEM",
              allEntriesRevoked: true,
            },
          );
        }
        return;
      }
      if (input.outcome.kind === "REVOCATION_FAILED") {
        entry.status = transitionLedgerStatus(
          entry.status,
          "REVOCATION_FAILED",
          {
            actorRole: "SYSTEM",
          },
        );
        entry.lastError = input.outcome.errorMessage;
      }
    },
  };
}

export function makeTestSubject(
  status: AccessSubjectRecord["status"],
): AccessSubjectRecord {
  const now = new Date();
  return {
    id: randomUUID(),
    organizationId: "org-1",
    externalSubjectKey: "emp-1",
    fullName: "Budi Santoso",
    personalEmail: "budi@gmail.com",
    companyEmail: "budi@example.com",
    googleAccountEmail: "budi@example.com",
    githubUsername: "budisantoso",
    division: "TECH",
    roleCode: "DEV-BE",
    status,
    offboardEffectiveAt: null,
    offboardJobId: null,
    slaReminderSentAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function makeTestEntry(
  subjectId: string,
  provider: ProviderCode,
  status: AccessLedgerEntryRecord["status"],
  executionMode: ExecutionMode = "AUTO_API",
): AccessLedgerEntryRecord {
  const now = new Date();
  return {
    id: randomUUID(),
    subjectId,
    organizationId: "org-1",
    provider,
    executionMode,
    stage: 2,
    targetResource: "res",
    externalIdentifier: null,
    status,
    evidenceNote: null,
    lastError: null,
    provisionedAt: null,
    revokedAt: null,
    updatedBy: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function makeBossJob<T>(
  id: string,
  name: string,
  data: T,
  retryCount = 0,
): BossJobWithMetadata<T> {
  return {
    id,
    name,
    data,
    expireInSeconds: 60,
    retryCount,
    retryLimit: 5,
  };
}

export function createTestJobWorker(
  subject: AccessSubjectRecord,
  entries: AccessLedgerEntryRecord[],
  resolve: AdapterRegistry["resolve"] = async () => {
    throw new Error("Unexpected adapter resolve call");
  },
) {
  const bossClient = makeFakeBossClient();
  const worker = createJobWorker({
    bossClient,
    jobsRepo: makeMemoryJobsRepo(subject, entries),
    templatesService: { getByDivisionRole: async () => null },
    adapterRegistry: { resolve },
  });
  return { bossClient, worker };
}
