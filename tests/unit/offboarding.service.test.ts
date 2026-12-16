import { describe, expect, it } from "vitest";
import {
  StateTransitionError,
  ValidationError,
} from "../../src/server/shared/errors";
import {
  HR_ACTOR,
  INFRA_ACTOR,
  seedBatchScenario,
  setupOffboardingHarness,
  triggerActiveEmployee,
  triggerStageOneEmployee,
} from "../helpers/offboarding-harness";

describe("OffboardingService (Single, Batch, Scheduled & SLA)", () => {
  it("flags MATCHED, AMBIGUOUS, NOT_FOUND, and ALREADY_OFFBOARDING in previewBatchMatches and blocks triggerBatchOffboard on unresolved or duplicate items", async () => {
    const h = await setupOffboardingHarness();
    const { unique, amb1, amb2 } = await seedBatchScenario(h);

    await expect(
      h.offboardingService.previewBatchMatches(h.orgId, [
        { query: "Dewi Lestari", effectiveAt: "abc" },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      h.offboardingService.previewBatchMatches(h.orgId, [
        { query: "Dewi Lestari", effectiveAt: "2026-02-30" },
      ]),
    ).rejects.toBeInstanceOf(ValidationError);

    const preview = await h.offboardingService.previewBatchMatches(h.orgId, [
      { query: "DEWI.LESTARI@example.com" },
      { query: "budi" },
      { query: "unknown-person" },
      { query: "EMP-105" },
    ]);

    expect(preview.canProceed).toBe(false);
    expect(preview.items.map((i) => i.matchStatus)).toEqual([
      "MATCHED",
      "AMBIGUOUS",
      "NOT_FOUND",
      "ALREADY_OFFBOARDING",
    ]);
    expect(preview.items[0]?.matchedSubject?.id).toBe(unique.id);
    expect(preview.items[1]?.candidates.map((c) => c.id).sort()).toEqual(
      [amb1.id, amb2.id].sort(),
    );
    expect(preview.items[2]?.candidates).toHaveLength(0);

    await expect(
      h.offboardingService.triggerBatchOffboard(
        h.orgId,
        [{ query: "Dewi Lestari" }, { query: "budi" }, { query: "unknown" }],
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    expect(h.store.subjectsById.get(unique.id)?.status).toBe("ACTIVE");
    expect(h.store.subjectsById.get(amb1.id)?.status).toBe("ACTIVE");
    expect(h.store.subjectsById.get(amb2.id)?.status).toBe("ACTIVE");

    await expect(
      h.offboardingService.triggerBatchOffboard(
        h.orgId,
        [{ query: "Dewi Lestari" }, { query: "EMP-101" }],
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(h.store.subjectsById.get(unique.id)?.status).toBe("ACTIVE");
  });

  it("executes immediate offboarding when effectiveAt <= now and rolls up immediately if all entries are PENDING_PREREQUISITE", async () => {
    const now = new Date("2026-12-15T10:00:00.000Z");
    const h = await setupOffboardingHarness(() => now);
    const active = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-201",
      fullName: "Siti Aminah",
      companyEmail: "siti@example.com",
    });

    const immediate = await h.offboardingService.triggerOffboard(
      h.orgId,
      active.id,
      now,
      HR_ACTOR,
    );

    expect(immediate.subject.status).toBe("OFFBOARDING_IN_PROGRESS");
    expect(h.revokeEnqueueCalls).toEqual([active.id]);
    const mailEntry = immediate.ledgerEntries.find(
      (e) => e.provider === "MAIL_ROUNDCUBE",
    );
    const ghEntry = immediate.ledgerEntries.find(
      (e) => e.provider === "GITHUB_ORG",
    );
    expect(mailEntry?.status).toBe("REVOCATION_PENDING");
    expect(ghEntry?.status).toBe("REVOCATION_PENDING");

    const stage1 = await triggerStageOneEmployee(h, {
      externalSubjectKey: "EMP-202",
      fullName: "Tono Wijaya",
    });
    for (const e of h.store.entriesById.values()) {
      if (e.subjectId === stage1.id && e.stage === 1) {
        h.onboardingRepo.setEntryStatusForTest(h.orgId, e.id, "REVOKED");
      }
    }
    const prereqOnly = await h.offboardingService.triggerOffboard(
      h.orgId,
      stage1.id,
      now,
      HR_ACTOR,
    );
    expect(prereqOnly.subject.status).toBe("OFFBOARDED");
    expect(prereqOnly.ledgerEntries.every((e) => e.status === "REVOKED")).toBe(
      true,
    );
  });

  it("schedules future offboarding, keeps access intact until activation, and enforces cancellation guard", async () => {
    const now = new Date("2026-12-15T10:00:00.000Z");
    const h = await setupOffboardingHarness(() => now);
    const futureDate = new Date("2026-12-20T10:00:00.000Z");
    const scheduled = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-301",
      fullName: "Andi Kusuma",
      companyEmail: "andi@example.com",
    });

    const res = await h.offboardingService.triggerOffboard(
      h.orgId,
      scheduled.id,
      futureDate,
      HR_ACTOR,
    );

    expect(res.subject.status).toBe("OFFBOARDING_SCHEDULED");
    expect(
      res.ledgerEntries.every((e) => e.status === "REVOCATION_SCHEDULED"),
    ).toBe(true);
    expect(h.scheduledOffboards).toEqual([
      { subjectId: scheduled.id, effectiveAt: futureDate },
    ]);
    expect(h.revokeEnqueueCalls).toHaveLength(0);

    const cancelled = await h.offboardingService.cancelScheduledOffboard(
      h.orgId,
      scheduled.id,
      HR_ACTOR,
    );
    expect(cancelled.subject.status).toBe("ACTIVE");
    expect(cancelled.subject.offboardEffectiveAt).toBeNull();
    expect(
      cancelled.ledgerEntries.every((e) => e.status === "PROVISIONED"),
    ).toBe(true);
    expect(h.cancelledOffboards).toEqual([scheduled.id]);

    const rescheduled = await h.offboardingService.triggerOffboard(
      h.orgId,
      scheduled.id,
      futureDate,
      HR_ACTOR,
    );
    expect(rescheduled.subject.status).toBe("OFFBOARDING_SCHEDULED");

    await h.offboardingService.activateScheduledOffboard(h.orgId, scheduled.id);
    const detail = await h.onboardingService.getSubjectDetail(
      h.orgId,
      scheduled.id,
    );
    expect(detail.subject.status).toBe("OFFBOARDING_IN_PROGRESS");
    expect(h.revokeEnqueueCalls).toEqual([scheduled.id]);

    await expect(
      h.offboardingService.cancelScheduledOffboard(
        h.orgId,
        scheduled.id,
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);

    await expect(
      h.offboardingService.triggerOffboard(
        h.orgId,
        scheduled.id,
        futureDate,
        INFRA_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);
  });

  it("sends at most one Indonesian SLA reminder per 24h window for overdue OFFBOARDING_IN_PROGRESS subjects", async () => {
    const effectiveAt = new Date("2026-12-15T10:00:00.000Z");
    const h = await setupOffboardingHarness(() => effectiveAt);
    const subject = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-401",
      fullName: "Nadia Putri",
      companyEmail: "nadia@example.com",
    });

    await h.offboardingService.triggerOffboard(
      h.orgId,
      subject.id,
      effectiveAt,
      HR_ACTOR,
    );

    await h.offboardingService.sendOverdueSlaReminders(
      new Date("2026-12-16T09:59:00.000Z"),
    );
    expect(h.slaReminders).toHaveLength(0);

    h.setSlaSendEnabled(false);
    const unsentSummary = await h.offboardingService.sendOverdueSlaReminders(
      new Date("2026-12-16T10:15:00.000Z"),
    );
    expect(unsentSummary).toEqual({ checked: 1, reminded: 0, skipped: 1 });
    expect(
      h.store.audits.filter(
        (a) => a.action === "offboarding.sla_reminder_sent",
      ),
    ).toHaveLength(0);
    h.setSlaSendEnabled(true);

    await h.offboardingService.sendOverdueSlaReminders(
      new Date("2026-12-16T10:30:00.000Z"),
    );
    expect(h.slaReminders).toHaveLength(1);
    expect(h.slaReminders[0]?.subject.id).toBe(subject.id);
    expect(h.slaReminders[0]?.recipients).toContain("infra@example.com");

    await h.offboardingService.sendOverdueSlaReminders(
      new Date("2026-12-16T11:30:00.000Z"),
    );
    expect(h.slaReminders).toHaveLength(1);

    await h.offboardingService.sendOverdueSlaReminders(
      new Date("2026-12-17T10:31:00.000Z"),
    );
    expect(h.slaReminders).toHaveLength(2);
  });

  it("rejects calendar rollover dates like 2026-02-30, rejects future scheduled offboarding for pre-ACTIVE subjects, and cancels orphaned job on immediate override", async () => {
    const now = new Date("2026-12-15T10:00:00.000Z");
    const h = await setupOffboardingHarness(() => now);
    const stage1 = await triggerStageOneEmployee(h, {
      externalSubjectKey: "EMP-901",
      fullName: "Eko Prasetyo",
    });
    const active = await triggerActiveEmployee(h, {
      externalSubjectKey: "EMP-902",
      fullName: "Larasati Putri",
      companyEmail: "larasati@example.com",
    });

    await expect(
      h.offboardingService.triggerOffboard(
        h.orgId,
        active.id,
        "2026-02-30",
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      h.offboardingService.triggerOffboard(
        h.orgId,
        stage1.id,
        new Date("2026-12-20T10:00:00.000Z"),
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);

    await h.offboardingService.triggerOffboard(
      h.orgId,
      active.id,
      new Date("2026-12-20T10:00:00.000Z"),
      HR_ACTOR,
    );
    expect(h.store.subjectsById.get(active.id)?.offboardJobId).toBe(
      `job-${active.id}`,
    );

    const overridden = await h.offboardingService.triggerOffboard(
      h.orgId,
      active.id,
      now,
      HR_ACTOR,
    );
    expect(overridden.subject.status).toBe("OFFBOARDING_IN_PROGRESS");
    expect(h.cancelledOffboardCalls).toEqual([
      { subjectId: active.id, jobId: `job-${active.id}` },
    ]);
    expect(h.revokeEnqueueCalls).toEqual([active.id]);
  });
});
