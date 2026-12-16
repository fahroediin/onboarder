import PgBoss from "pg-boss";
import {
  processSingleRevocationEntry,
  runMultiEntryRevocationBatch,
  runStageTwoProvisionBatch,
} from "./boss.handlers.ts";
import { createDrizzleJobsRepo, type JobsRepo } from "./boss.repo.ts";
import {
  DEFAULT_RETRY_OPTIONS,
  QUEUE_NAMES,
  type BossClient,
  type ExecuteOffboardJobPayload,
  type JobWorker,
  type JobWorkerDeps,
  type RevokeEntryJobPayload,
  type StageTwoJobPayload,
} from "./boss.types.ts";

export { QUEUE_NAMES } from "./boss.types.ts";
export type {
  BossClient,
  BossJobWithMetadata,
  BossWorkHandler,
  ExecuteOffboardJobPayload,
  JobWorker,
  JobWorkerDeps,
  RevokeEntryJobPayload,
  StageTwoJobPayload,
} from "./boss.types.ts";

function resolveJobsRepo(deps: JobWorkerDeps): JobsRepo {
  if (deps.jobsRepo) return deps.jobsRepo;
  if (deps.db) return createDrizzleJobsRepo(deps.db);
  throw new Error("JobWorker requires either jobsRepo or db");
}

function resolveBossClient(deps: JobWorkerDeps): BossClient {
  if (deps.bossClient) return deps.bossClient;
  if (deps.connectionString) {
    return new PgBoss({ connectionString: deps.connectionString });
  }
  throw new Error("JobWorker requires either bossClient or connectionString");
}

/**
 * Creates the pg-boss worker and JobScheduler implementation for provisioning and offboarding queues.
 */
export function createJobWorker(deps: JobWorkerDeps): JobWorker {
  const jobsRepo = resolveJobsRepo(deps);
  const boss = resolveBossClient(deps);
  let started = false;

  boss.on("error", (err) => {
    console.error("pg-boss error:", err);
  });

  const sharedDeps = {
    jobsRepo,
    templatesService: deps.templatesService,
    adapterRegistry: deps.adapterRegistry,
  };

  async function enqueueRevocations(
    organizationId: string,
    subjectId: string,
  ): Promise<void> {
    const entries = await jobsRepo.listSubjectEntries(
      organizationId,
      subjectId,
    );
    const pendingAuto = entries.filter(
      (e) =>
        e.status === "REVOCATION_PENDING" && e.executionMode === "AUTO_API",
    );
    for (const entry of pendingAuto) {
      await boss.send(
        QUEUE_NAMES.REVOKE_ENTRY,
        { organizationId, subjectId, entryId: entry.id },
        {
          ...DEFAULT_RETRY_OPTIONS,
          singletonKey: `revoke:${organizationId}:${entry.id}`,
        },
      );
    }
  }

  return {
    async start(): Promise<void> {
      await boss.start();
      for (const name of Object.values(QUEUE_NAMES)) {
        await boss.createQueue(name, { name, ...DEFAULT_RETRY_OPTIONS });
      }
      await boss.schedule(
        QUEUE_NAMES.OFFBOARD_SLA_CHECK,
        "0 * * * *",
        {},
        DEFAULT_RETRY_OPTIONS,
      );

      await boss.work<StageTwoJobPayload>(
        QUEUE_NAMES.PROVISION_STAGE_2,
        { includeMetadata: true },
        async (jobs) => {
          for (const job of jobs) {
            const { organizationId, subjectId } = job.data;
            const subject = await jobsRepo.findSubject(
              organizationId,
              subjectId,
            );
            if (!subject || subject.status !== "ONBOARDING_STAGE_2") continue;
            const entries = await jobsRepo.listSubjectEntries(
              organizationId,
              subjectId,
            );
            await runStageTwoProvisionBatch(
              sharedDeps,
              subject,
              entries,
              job.retryCount >= job.retryLimit,
            );
          }
        },
      );

      await boss.work<ExecuteOffboardJobPayload>(
        QUEUE_NAMES.EXECUTE_OFFBOARD,
        { includeMetadata: true },
        async (jobs) => {
          for (const job of jobs) {
            const { organizationId, subjectId } = job.data;
            if (deps.onExecuteOffboard) {
              await deps.onExecuteOffboard(organizationId, subjectId);
              continue;
            }
            const res = await jobsRepo.applyExecuteOffboard(
              organizationId,
              subjectId,
            );
            if (res.executed && res.hasAutoRevocations) {
              await enqueueRevocations(organizationId, subjectId);
            }
          }
        },
      );

      await boss.work<RevokeEntryJobPayload>(
        QUEUE_NAMES.REVOKE_ENTRY,
        { includeMetadata: true },
        async (jobs) => {
          for (const job of jobs) {
            const { organizationId, subjectId, entryId } = job.data;
            const isFinal = job.retryCount >= job.retryLimit;
            if (entryId) {
              const found = await jobsRepo.findEntryAndSubject(
                organizationId,
                entryId,
              );
              if (found) {
                await processSingleRevocationEntry(
                  sharedDeps,
                  found.subject,
                  found.entry,
                  isFinal,
                );
              }
              continue;
            }
            const subject = await jobsRepo.findSubject(
              organizationId,
              subjectId,
            );
            if (!subject) continue;
            const entries = await jobsRepo.listSubjectEntries(
              organizationId,
              subjectId,
            );
            await runMultiEntryRevocationBatch(
              sharedDeps,
              subject,
              entries,
              isFinal,
            );
          }
        },
      );

      await boss.work<Record<string, unknown>>(
        QUEUE_NAMES.OFFBOARD_SLA_CHECK,
        { includeMetadata: true },
        async () => {
          if (deps.onOffboardSlaCheck) await deps.onOffboardSlaCheck();
        },
      );

      started = true;
    },

    async stop(): Promise<void> {
      started = false;
      await boss.stop({ graceful: true, timeout: 10000 });
    },

    async isReady(): Promise<boolean> {
      if (!started) return false;
      try {
        return Boolean(await boss.isInstalled());
      } catch {
        return false;
      }
    },

    async enqueueStageTwo(
      organizationId: string,
      subjectId: string,
    ): Promise<void> {
      await boss.send(
        QUEUE_NAMES.PROVISION_STAGE_2,
        { organizationId, subjectId },
        {
          ...DEFAULT_RETRY_OPTIONS,
          singletonKey: `stage2:${organizationId}:${subjectId}`,
        },
      );
    },

    async scheduleOffboard(
      organizationId: string,
      subjectId: string,
      effectiveAt: Date,
    ): Promise<void> {
      const jobId = await boss.sendAfter(
        QUEUE_NAMES.EXECUTE_OFFBOARD,
        { organizationId, subjectId },
        {
          ...DEFAULT_RETRY_OPTIONS,
          singletonKey: `offboard:${organizationId}:${subjectId}`,
        },
        effectiveAt,
      );
      await jobsRepo.setSubjectOffboardJobId(organizationId, subjectId, jobId);
    },

    async cancelScheduledOffboard(
      organizationId: string,
      subjectId: string,
      jobIdOverride?: string,
    ): Promise<void> {
      const existingJobId =
        jobIdOverride ??
        (await jobsRepo.getSubjectOffboardJobId(organizationId, subjectId));
      if (existingJobId) {
        await boss.cancel(QUEUE_NAMES.EXECUTE_OFFBOARD, existingJobId);
      }
      await jobsRepo.setSubjectOffboardJobId(organizationId, subjectId, null);
    },

    enqueueRevocations,
  };
}
