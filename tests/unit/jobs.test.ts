import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app.ts";
import {
  TransientAdapterError,
  type ProvisioningAdapter,
} from "../../src/server/features/connectors/port.ts";
import { QUEUE_NAMES } from "../../src/server/features/jobs/boss.ts";
import {
  createTestJobWorker,
  makeBossJob,
  makeTestEntry,
  makeTestSubject,
} from "../helpers/jobs-fake.ts";

describe("pg-boss JobWorker & App wiring", () => {
  it("registers queues with retryLimit 5 + exponential backoff, tracks readiness, and schedules/cancels offboards", async () => {
    const subject = makeTestSubject("ONBOARDING_STAGE_2");
    const { bossClient, worker } = createTestJobWorker(subject, []);

    expect(await worker.isReady()).toBe(false);
    await worker.start();
    expect(await worker.isReady()).toBe(true);
    expect(bossClient.createdQueues.map((q) => q.name)).toEqual([
      QUEUE_NAMES.PROVISION_STAGE_2,
      QUEUE_NAMES.EXECUTE_OFFBOARD,
      QUEUE_NAMES.REVOKE_ENTRY,
      QUEUE_NAMES.OFFBOARD_SLA_CHECK,
    ]);
    expect(bossClient.createdQueues[0]?.options).toMatchObject({
      retryLimit: 5,
      retryBackoff: true,
    });
    expect(bossClient.schedules).toEqual([
      { name: QUEUE_NAMES.OFFBOARD_SLA_CHECK, cron: "0 * * * *" },
    ]);

    const effectiveAt = new Date("2026-12-20T10:00:00.000Z");
    await worker.scheduleOffboard("org-1", subject.id, effectiveAt);
    expect(subject.offboardJobId).toBe("offboard-job-1");
    await worker.cancelScheduledOffboard("org-1", subject.id);
    expect(bossClient.cancelled).toEqual([
      { name: QUEUE_NAMES.EXECUTE_OFFBOARD, id: "offboard-job-1" },
    ]);
    expect(subject.offboardJobId).toBeNull();

    await worker.stop();
    expect(await worker.isReady()).toBe(false);
  });

  it("does not starve healthy Stage 2 siblings on transient errors, rolls up on retry, and records FAILED at retryLimit", async () => {
    const subject = makeTestSubject("ONBOARDING_STAGE_2");
    const ghEntry = makeTestEntry(
      subject.id,
      "GITHUB_ORG",
      "PENDING_EXECUTION",
    );
    const driveEntry = makeTestEntry(
      subject.id,
      "GOOGLE_DRIVE",
      "PENDING_EXECUTION",
    );

    let failGithub = true;
    const ghAdapter: ProvisioningAdapter = {
      provision: async () => {
        if (failGithub) throw new TransientAdapterError("GitHub 503");
        return {
          mode: "AUTO_API",
          status: "PROVISIONED",
          externalIdentifier: "budi|1",
        };
      },
      revoke: async () => ({ mode: "AUTO_API", status: "REVOKED" }),
    };
    const driveAdapter: ProvisioningAdapter = {
      provision: async () => ({
        mode: "AUTO_API",
        status: "PROVISIONED",
        externalIdentifier: "folder-1:perm-1",
      }),
      revoke: async () => ({ mode: "AUTO_API", status: "REVOKED" }),
    };

    const { bossClient, worker } = createTestJobWorker(
      subject,
      [ghEntry, driveEntry],
      async (_orgId, provider) =>
        provider === "GITHUB_ORG" ? ghAdapter : driveAdapter,
    );
    await worker.start();

    const handler = bossClient.handlers.get(QUEUE_NAMES.PROVISION_STAGE_2);
    const job = makeBossJob("job-1", QUEUE_NAMES.PROVISION_STAGE_2, {
      organizationId: "org-1",
      subjectId: subject.id,
    });
    await expect(handler?.([job])).rejects.toThrow("GitHub 503");
    expect(driveEntry.status).toBe("PROVISIONED");
    expect(ghEntry.status).toBe("PENDING_EXECUTION");
    expect(subject.status).toBe("ONBOARDING_STAGE_2");

    failGithub = false;
    await handler?.([{ ...job, retryCount: 1 }]);
    expect(ghEntry.status).toBe("PROVISIONED");
    expect(subject.status).toBe("ACTIVE");

    const failSub = makeTestSubject("ONBOARDING_STAGE_2");
    const failEntry = makeTestEntry(
      failSub.id,
      "GITHUB_ORG",
      "PENDING_EXECUTION",
    );
    const { bossClient: failBoss, worker: failWorker } = createTestJobWorker(
      failSub,
      [failEntry],
      async () => ({
        provision: async () => {
          throw new TransientAdapterError("GitHub permanent outage");
        },
        revoke: async () => ({ mode: "AUTO_API", status: "REVOKED" }),
      }),
    );
    await failWorker.start();
    await failBoss.handlers.get(QUEUE_NAMES.PROVISION_STAGE_2)?.([
      makeBossJob(
        "job-final",
        QUEUE_NAMES.PROVISION_STAGE_2,
        { organizationId: "org-1", subjectId: failSub.id },
        5,
      ),
    ]);
    expect(failEntry.status).toBe("FAILED");
    expect(failEntry.lastError).toBe("GitHub permanent outage");
  });

  it("executes EXECUTE_OFFBOARD across mixed entries, enqueues AUTO_API revocations, and rolls up directly when all entries are PENDING_PREREQUISITE", async () => {
    const subject = makeTestSubject("OFFBOARDING_SCHEDULED");
    subject.offboardJobId = "offboard-job-1";
    const ghEntry = makeTestEntry(
      subject.id,
      "GITHUB_ORG",
      "PROVISIONED",
      "AUTO_API",
    );
    ghEntry.provisionedAt = new Date();
    const mailEntry = makeTestEntry(
      subject.id,
      "MAIL_ROUNDCUBE",
      "PROVISIONED",
      "MANUAL_TASK",
    );
    const driveEntry = makeTestEntry(
      subject.id,
      "GOOGLE_DRIVE",
      "PENDING_PREREQUISITE",
      "AUTO_API",
    );

    const { bossClient, worker } = createTestJobWorker(subject, [
      ghEntry,
      mailEntry,
      driveEntry,
    ]);
    await worker.start();
    await bossClient.handlers.get(QUEUE_NAMES.EXECUTE_OFFBOARD)?.([
      makeBossJob("job-off-1", QUEUE_NAMES.EXECUTE_OFFBOARD, {
        organizationId: "org-1",
        subjectId: subject.id,
      }),
    ]);

    expect(subject.status).toBe("OFFBOARDING_IN_PROGRESS");
    expect(subject.offboardJobId).toBeNull();
    expect(ghEntry.status).toBe("REVOCATION_PENDING");
    expect(mailEntry.status).toBe("REVOCATION_PENDING");
    expect(driveEntry.status).toBe("REVOKED");
    expect(bossClient.sent).toHaveLength(1);
    expect(bossClient.sent[0]).toMatchObject({
      name: QUEUE_NAMES.REVOKE_ENTRY,
      data: {
        organizationId: "org-1",
        subjectId: subject.id,
        entryId: ghEntry.id,
      },
    });

    const prereqSub = makeTestSubject("OFFBOARDING_SCHEDULED");
    const prereqDrive = makeTestEntry(
      prereqSub.id,
      "GOOGLE_DRIVE",
      "PENDING_PREREQUISITE",
      "AUTO_API",
    );
    const { bossClient: prereqBoss, worker: prereqWorker } =
      createTestJobWorker(prereqSub, [prereqDrive]);
    await prereqWorker.start();
    await prereqBoss.handlers.get(QUEUE_NAMES.EXECUTE_OFFBOARD)?.([
      makeBossJob("job-off-2", QUEUE_NAMES.EXECUTE_OFFBOARD, {
        organizationId: "org-1",
        subjectId: prereqSub.id,
      }),
    ]);
    expect(prereqDrive.status).toBe("REVOKED");
    expect(prereqSub.status).toBe("OFFBOARDED");
    expect(prereqBoss.sent).toHaveLength(0);
  });

  it("transitions unprovisioned FAILED and PENDING_EXECUTION GOOGLE_DRIVE entries directly to REVOKED and OFFBOARDED without enqueueing revocations", async () => {
    const sub = makeTestSubject("OFFBOARDING_SCHEDULED");
    const failedDrive = makeTestEntry(
      sub.id,
      "GOOGLE_DRIVE",
      "FAILED",
      "AUTO_API",
    );
    const pendingGh = makeTestEntry(
      sub.id,
      "GITHUB_ORG",
      "PENDING_EXECUTION",
      "AUTO_API",
    );
    const alreadyRevoked = makeTestEntry(
      sub.id,
      "MAIL_ROUNDCUBE",
      "REVOKED",
      "MANUAL_TASK",
    );

    const { bossClient, worker } = createTestJobWorker(sub, [
      failedDrive,
      pendingGh,
      alreadyRevoked,
    ]);
    await worker.start();
    await bossClient.handlers.get(QUEUE_NAMES.EXECUTE_OFFBOARD)?.([
      makeBossJob("job-off-unprov", QUEUE_NAMES.EXECUTE_OFFBOARD, {
        organizationId: "org-1",
        subjectId: sub.id,
      }),
    ]);

    expect(failedDrive.status).toBe("REVOKED");
    expect(pendingGh.status).toBe("REVOKED");
    expect(sub.status).toBe("OFFBOARDED");
    expect(bossClient.sent).toHaveLength(0);
  });

  it("executes revocations, rolls up subject to OFFBOARDED, and logs unexpected errors in app.ts", async () => {
    const subject = makeTestSubject("OFFBOARDING_IN_PROGRESS");
    const ghEntry = makeTestEntry(
      subject.id,
      "GITHUB_ORG",
      "REVOCATION_PENDING",
    );
    const { bossClient, worker } = createTestJobWorker(
      subject,
      [ghEntry],
      async () => ({
        provision: async () => ({
          mode: "AUTO_API",
          status: "PROVISIONED",
          externalIdentifier: null,
        }),
        revoke: async () => ({ mode: "AUTO_API", status: "REVOKED" }),
      }),
    );
    await worker.start();
    await worker.enqueueRevocations("org-1", subject.id);
    expect(bossClient.sent).toHaveLength(1);

    await bossClient.handlers.get(QUEUE_NAMES.REVOKE_ENTRY)?.([
      makeBossJob("job-rev-1", QUEUE_NAMES.REVOKE_ENTRY, {
        organizationId: "org-1",
        subjectId: subject.id,
        entryId: ghEntry.id,
      }),
    ]);
    expect(ghEntry.status).toBe("REVOKED");
    expect(subject.status).toBe("OFFBOARDED");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = createApp({
      system: {
        nodeEnv: "test",
        checkDb: async () => true,
        checkQueue: async () => true,
        resetState: async () => {},
      },
    });
    app.get("/test-unhandled", () => {
      throw new Error("unexpected failure");
    });
    const res = await app.request("/test-unhandled");
    expect(res.status).toBe(500);
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
