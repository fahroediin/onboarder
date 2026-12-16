import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { SmtpMailMessage } from "../../src/server/features/connectors/adapters/sop-email.adapter";
import {
  QUEUE_NAMES,
  createJobWorker,
} from "../../src/server/features/jobs/boss";
import { createSmtpSlaNotifier } from "../../src/server/features/offboarding/offboarding.notifier";
import {
  makeFakeBossClient,
  makeMemoryJobsRepo,
  makeTestSubject,
} from "../helpers/jobs-fake";
import {
  loginAs,
  makeDisabledSopConnectorConfig,
  setupOffboardingHarness,
  triggerActiveEmployee,
} from "../helpers/offboarding-harness";

describe("Offboarding HTTP Routes, HRIS Idempotency, Notifier & Boss Hooks", () => {
  it("enforces RBAC, UUID validation, batch preview/execute, scheduled cancel, and monitoring", async () => {
    const now = new Date("2026-12-15T10:00:00.000Z");
    const h = await setupOffboardingHarness(() => now);
    const emp1 = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-501",
      fullName: "Bagus Pratama",
      companyEmail: "bagus@example.com",
    });
    const emp2 = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-502",
      fullName: "Rina Sari",
      companyEmail: "rina@example.com",
    });

    expect((await h.app.request("/api/offboarding/monitoring")).status).toBe(
      401,
    );
    const hrCookie = await loginAs(h.app, "hr@example.com");
    const infraCookie = await loginAs(h.app, "infra@example.com");

    const invalidUuidRes = await h.app.request("/api/offboarding/not-a-uuid", {
      method: "POST",
      headers: { cookie: hrCookie },
    });
    expect(invalidUuidRes.status).toBe(400);

    const infraTriggerRes = await h.app.request(`/api/offboarding/${emp1.id}`, {
      method: "POST",
      headers: { cookie: infraCookie, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(infraTriggerRes.status).toBe(403);

    const invalidPreviewRes = await h.app.request(
      "/api/offboarding/preview-batch",
      {
        method: "POST",
        headers: { cookie: hrCookie, "content-type": "application/json" },
        body: JSON.stringify({
          lines: [{ query: "bagus@example.com", effectiveAt: "2026-02-30" }],
        }),
      },
    );
    expect(invalidPreviewRes.status).toBe(400);

    const previewRes = await h.app.request("/api/offboarding/preview-batch", {
      method: "POST",
      headers: { cookie: hrCookie, "content-type": "application/json" },
      body: JSON.stringify({
        lines: [{ query: "bagus@example.com" }, { query: "EMP-502" }],
      }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = z
      .object({
        canProceed: z.boolean(),
        summary: z.object({ matched: z.number() }),
      })
      .parse(await previewRes.json());
    expect(previewBody.canProceed).toBe(true);
    expect(previewBody.summary.matched).toBe(2);

    const batchRes = await h.app.request("/api/offboarding/batch", {
      method: "POST",
      headers: { cookie: hrCookie, "content-type": "application/json" },
      body: JSON.stringify({
        items: [
          { query: "bagus@example.com" },
          { query: "EMP-502", effectiveAt: "2026-12-20T10:00:00.000Z" },
        ],
      }),
    });
    expect(batchRes.status).toBe(200);

    const cancelOk = await h.app.request(`/api/offboarding/${emp2.id}/cancel`, {
      method: "POST",
      headers: { cookie: hrCookie },
    });
    expect(cancelOk.status).toBe(200);

    const cancelInProgress = await h.app.request(
      `/api/offboarding/${emp1.id}/cancel`,
      {
        method: "POST",
        headers: { cookie: hrCookie },
      },
    );
    expect(cancelInProgress.status).toBe(409);

    const monRes = await h.app.request("/api/offboarding/monitoring", {
      headers: { cookie: infraCookie },
    });
    expect(monRes.status).toBe(200);
    const monBody = z
      .object({
        items: z.array(z.object({ subject: z.object({ id: z.string() }) })),
      })
      .parse(await monRes.json());
    expect(monBody.items.map((i) => i.subject.id)).toEqual([emp1.id]);
  });

  it("handles HRIS /api/v1/events/offboard and /api/v1/events/offboard-batch with Idempotency-Key replay and 409 conflict", async () => {
    const now = new Date("2026-12-15T10:00:00.000Z");
    const h = await setupOffboardingHarness(() => now);
    const key = await h.authService.createApiKey(h.orgId, "HRIS", null);
    const emp1 = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-601",
      fullName: "Fajar Nugroho",
      companyEmail: "fajar@example.com",
    });
    const emp2 = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-602",
      fullName: "Maya Putri",
      companyEmail: "maya@example.com",
    });

    const singleReq = (idemp: string, body: unknown) =>
      h.app.request("/api/v1/events/offboard", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key.rawKey,
          "idempotency-key": idemp,
        },
        body: JSON.stringify(body),
      });

    const r1 = await singleReq("off-1", { external_subject_key: "EMP-601" });
    expect(r1.status).toBe(200);
    const r2 = await singleReq("off-1", { external_subject_key: "EMP-601" });
    expect(r2.status).toBe(200);
    expect(h.revokeEnqueueCalls).toEqual([emp1.id]);

    const rConflict = await singleReq("off-1", {
      external_subject_key: "EMP-602",
    });
    expect(rConflict.status).toBe(409);

    const batchReq = (idemp: string, body: unknown) =>
      h.app.request("/api/v1/events/offboard-batch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key.rawKey,
          "idempotency-key": idemp,
        },
        body: JSON.stringify(body),
      });

    const b1 = await batchReq("off-batch-1", {
      items: [{ query: "EMP-602", effective_at: "2026-12-21T10:00:00.000Z" }],
    });
    expect(b1.status).toBe(200);
    const b2 = await batchReq("off-batch-1", {
      items: [{ query: "EMP-602", effective_at: "2026-12-21T10:00:00.000Z" }],
    });
    expect(b2.status).toBe(200);
    expect(h.scheduledOffboards).toHaveLength(1);
    expect(h.scheduledOffboards[0]?.subjectId).toBe(emp2.id);
  });

  it("formats Indonesian SLA reminder emails via createSmtpSlaNotifier and invokes boss.ts offboard/SLA hooks", async () => {
    const sent: SmtpMailMessage[] = [];
    const notifier = createSmtpSlaNotifier({
      connectorsService: {
        getDecryptedConnectorConfig: async () => null,
      },
      createTransport: () => ({
        sendMail: async (msg) => {
          sent.push(msg);
          return { messageId: "msg-sla-1" };
        },
      }),
    });

    const subject = makeTestSubject("OFFBOARDING_IN_PROGRESS");
    const sentOk = await notifier.sendSlaReminder({
      organizationId: "org-1",
      subject,
      pendingEntries: [],
      recipients: ["infra@example.com", "admin@example.com"],
      offboardEffectiveAt: new Date("2026-12-14T10:00:00.000Z"),
      slaHours: 24,
      now: new Date("2026-12-15T11:00:00.000Z"),
    });
    expect(sentOk).toBe(true);

    const emptyRecipOk = await notifier.sendSlaReminder({
      organizationId: "org-1",
      subject,
      pendingEntries: [],
      recipients: [],
      offboardEffectiveAt: new Date("2026-12-14T10:00:00.000Z"),
      slaHours: 24,
      now: new Date("2026-12-15T11:00:00.000Z"),
    });
    expect(emptyRecipOk).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("infra@example.com, admin@example.com");
    expect(sent[0]?.subject).toContain("Peringatan SLA Offboarding");
    expect(sent[0]?.text).toContain("melewati batas SLA 24 jam");

    const disabledNotifier = createSmtpSlaNotifier({
      connectorsService: {
        getDecryptedConnectorConfig: async () =>
          makeDisabledSopConnectorConfig("org-1"),
      },
      createTransport: () => ({
        sendMail: async () => ({ messageId: "unused" }),
      }),
    });
    expect(
      await disabledNotifier.sendSlaReminder({
        organizationId: "org-1",
        subject,
        pendingEntries: [],
        recipients: ["hr@example.com"],
        offboardEffectiveAt: new Date("2026-12-14T10:00:00.000Z"),
        slaHours: 24,
        now: new Date("2026-12-15T11:00:00.000Z"),
      }),
    ).toBe(false);

    const bossClient = makeFakeBossClient();
    const execCalls: string[] = [];
    let slaChecks = 0;
    const worker = createJobWorker({
      bossClient,
      jobsRepo: makeMemoryJobsRepo(subject, []),
      templatesService: { getByDivisionRole: async () => null },
      adapterRegistry: {
        resolve: async () => {
          throw new Error("Unused");
        },
      },
      onExecuteOffboard: async (orgId, subId) => {
        execCalls.push(`${orgId}:${subId}`);
      },
      onOffboardSlaCheck: async () => {
        slaChecks += 1;
      },
    });
    await worker.start();
    await bossClient.handlers.get(QUEUE_NAMES.EXECUTE_OFFBOARD)?.([
      {
        id: "job-exec-1",
        name: QUEUE_NAMES.EXECUTE_OFFBOARD,
        data: { organizationId: "org-1", subjectId: subject.id },
        expireInSeconds: 60,
        retryCount: 0,
        retryLimit: 5,
      },
    ]);
    await bossClient.handlers.get(QUEUE_NAMES.OFFBOARD_SLA_CHECK)?.([
      {
        id: "job-sla-1",
        name: QUEUE_NAMES.OFFBOARD_SLA_CHECK,
        data: {},
        expireInSeconds: 60,
        retryCount: 0,
        retryLimit: 5,
      },
    ]);
    expect(execCalls).toEqual([`org-1:${subject.id}`]);
    expect(slaChecks).toBe(1);
  });
});
