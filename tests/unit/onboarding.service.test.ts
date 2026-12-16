import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ConflictError,
  ForbiddenError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import {
  HR_ACTOR,
  INFRA_ACTOR,
  SYSTEM_ACTOR,
  postHrisOnboardEvent,
  setupTechBeHarness,
  techBeInput,
} from "../helpers/onboarding-harness";

describe("OnboardingService & Two-Stage Engine", () => {
  it("validates github_username and places Stage 1 in PENDING_EXECUTION and Stage 2 in PENDING_PREREQUISITE", async () => {
    const { orgId, service, stageTwoCalls } = await setupTechBeHarness();

    await expect(
      service.triggerOnboarding(
        orgId,
        techBeInput({ fullName: "Budi Santoso" }),
        HR_ACTOR,
      ),
    ).rejects.toThrow(/githubUsername/i);

    const created = await service.triggerOnboarding(
      orgId,
      {
        external_subject_key: "EMP-1001",
        full_name: "Budi Santoso",
        personal_email: "budi@gmail.com",
        github_username: "budi-dev",
        division: "TECH",
        role_code: "DEV-BE",
      },
      HR_ACTOR,
    );

    expect(created.subject.status).toBe("ONBOARDING_STAGE_1");
    expect(created.ledgerEntries).toHaveLength(7);

    const byProvider = new Map(
      created.ledgerEntries.map((e) => [e.provider, e]),
    );
    for (const p of [
      "MAIL_ROUNDCUBE",
      "OUTSYSTEMS",
      "FORTIGATE_VPN",
    ] as const) {
      expect(byProvider.get(p)?.status).toBe("PENDING_EXECUTION");
    }
    for (const p of [
      "GITHUB_ORG",
      "GOOGLE_DRIVE",
      "PM_TOOL",
      "SOP_EMAIL",
    ] as const) {
      expect(byProvider.get(p)?.status).toBe("PENDING_PREREQUISITE");
    }
    expect(stageTwoCalls).toHaveLength(0);
  });

  it("replays POST /api/v1/events/onboard on duplicate Idempotency-Key without creating duplicates", async () => {
    const { app, orgId, authService } = await setupTechBeHarness();
    const createdKey = await authService.createApiKey(orgId, "HRIS", null);

    expect(
      (await app.request("/api/v1/events/onboard", { method: "POST" })).status,
    ).toBe(401);

    const payload = {
      external_subject_key: "EMP-2002",
      full_name: "Siti Aminah",
      github_username: "siti-dev",
      division: "TECH",
      role_code: "DEV-BE",
    };

    const postEvent = (body: unknown) =>
      postHrisOnboardEvent(app, createdKey.rawKey, "hris-evt-001", body);

    const res1 = await postEvent(payload);
    const res2 = await postEvent(payload);
    expect([res1.status, res2.status]).toEqual([201, 201]);

    const schema = z.object({
      subject: z.object({ id: z.string().uuid() }),
      ledgerEntries: z.array(z.object({ id: z.string().uuid() })),
    });
    const body1 = schema.parse(await res1.json());
    const body2 = schema.parse(await res2.json());
    expect(body2.subject.id).toBe(body1.subject.id);
    expect(body2.ledgerEntries).toHaveLength(7);

    const mismatchRes = await postEvent({
      ...payload,
      full_name: "Different Person",
    });
    expect(mismatchRes.status).toBe(409);
  });

  it("supports re-hire after OFFBOARDED while rejecting active duplicate external_subject_key", async () => {
    const { orgId, onboardingRepo, service } = await setupTechBeHarness();
    const payload = techBeInput({
      externalSubjectKey: "EMP-3003",
      fullName: "Andi Pratama",
      githubUsername: "andi-dev",
    });
    const first = await service.triggerOnboarding(orgId, payload, HR_ACTOR);
    onboardingRepo.setSubjectStatusForTest(orgId, first.subject.id, "ACTIVE");
    await expect(
      service.triggerOnboarding(orgId, payload, HR_ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
    onboardingRepo.setSubjectStatusForTest(
      orgId,
      first.subject.id,
      "OFFBOARDED",
    );
    const rehire = await service.triggerOnboarding(orgId, payload, HR_ACTOR);
    expect(rehire.subject.id).not.toBe(first.subject.id);
    expect(rehire.subject.status).toBe("ONBOARDING_STAGE_1");
  });

  it("updates googleAccountEmail/githubUsername/personalEmail, audits update, and rejects OFFBOARDED", async () => {
    const { orgId, onboardingRepo, service } = await setupTechBeHarness();
    const created = await service.triggerOnboarding(
      orgId,
      techBeInput({ fullName: "Sari Dewi", githubUsername: "sari-gh" }),
      HR_ACTOR,
    );
    const updated = await service.updateSubjectProfile(
      orgId,
      created.subject.id,
      {
        googleAccountEmail: "Sari.Google@Gmail.com",
        personalEmail: "sari@yahoo.com",
      },
      HR_ACTOR,
    );
    expect(updated.googleAccountEmail).toBe("sari.google@gmail.com");
    expect(updated.personalEmail).toBe("sari@yahoo.com");
    expect(updated.githubUsername).toBe("sari-gh");
    const detail = await service.getSubjectDetail(orgId, created.subject.id);
    expect(
      detail.auditLogs.some((l) => l.action === "onboarding.subject_updated"),
    ).toBe(true);
    onboardingRepo.setSubjectStatusForTest(
      orgId,
      created.subject.id,
      "OFFBOARDED",
    );
    await expect(
      service.updateSubjectProfile(
        orgId,
        created.subject.id,
        { githubUsername: "x" },
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);
  });

  it("validates COMPANY_EMAIL_DOMAIN in advanceToStageTwo and guards concurrent Stage 2 scheduling", async () => {
    const { orgId, onboardingRepo, service, stageTwoCalls } =
      await setupTechBeHarness();
    const episode = await service.triggerOnboarding(
      orgId,
      techBeInput({
        externalSubjectKey: "EMP-4004",
        fullName: "Dewi Lestari",
        githubUsername: "dewi-dev",
      }),
      HR_ACTOR,
    );

    await expect(
      service.advanceToStageTwo(
        orgId,
        episode.subject.id,
        "dewi@gmail.com",
        INFRA_ACTOR,
      ),
    ).rejects.toThrow(/example\.com/i);
    await expect(
      service.advanceToStageTwo(
        orgId,
        episode.subject.id,
        "dewi@example.com",
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await Promise.all([
      service.advanceToStageTwo(
        orgId,
        episode.subject.id,
        "Dewi.Lestari@example.com",
        INFRA_ACTOR,
      ),
      service.advanceToStageTwo(
        orgId,
        episode.subject.id,
        "dewi.lestari@example.com",
        SYSTEM_ACTOR,
      ),
    ]);

    expect(stageTwoCalls).toEqual([episode.subject.id]);
    const detail = await service.getSubjectDetail(orgId, episode.subject.id);
    expect(detail.subject.status).toBe("ONBOARDING_STAGE_2");
    expect(detail.subject.companyEmail).toBe("dewi.lestari@example.com");
    expect(
      detail.ledgerEntries
        .filter((e) => e.stage === 2)
        .every((e) => e.status === "PENDING_EXECUTION"),
    ).toBe(true);

    onboardingRepo.setSubjectStatusForTest(
      orgId,
      episode.subject.id,
      "OFFBOARDED",
    );
    await expect(
      service.advanceToStageTwo(
        orgId,
        episode.subject.id,
        "dewi@example.com",
        INFRA_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);
  });

  it("skips Stage 1 wait and schedules Stage 2 immediately when pre-existing companyEmail is provided", async () => {
    const { orgId, service, stageTwoCalls } = await setupTechBeHarness();
    const bad = techBeInput({
      fullName: "Raka Wijaya",
      companyEmail: "raka@gmail.com",
      githubUsername: "raka-dev",
    });
    await expect(
      service.triggerOnboarding(orgId, bad, HR_ACTOR),
    ).rejects.toThrow(/example\.com/i);

    const good = techBeInput({
      externalSubjectKey: "EMP-5005",
      fullName: "Raka Wijaya",
      companyEmail: "Raka.Wijaya@example.com",
      githubUsername: "raka-dev",
    });
    const result = await service.triggerOnboarding(orgId, good, HR_ACTOR);
    expect(result.subject.status).toBe("ONBOARDING_STAGE_2");
    expect(result.subject.companyEmail).toBe("raka.wijaya@example.com");
    expect(
      result.ledgerEntries
        .filter((e) => e.stage === 2)
        .every((e) => e.status === "PENDING_EXECUTION"),
    ).toBe(true);
    expect(stageTwoCalls).toEqual([result.subject.id]);
  });

  it("allows only one winner when retryLedgerEntry is called concurrently on a FAILED entry", async () => {
    const { orgId, onboardingRepo, service, stageTwoCalls } =
      await setupTechBeHarness();
    const input = techBeInput({
      externalSubjectKey: "EMP-7007",
      fullName: "Tono Hartono",
      companyEmail: "tono@example.com",
      githubUsername: "tono-dev",
    });
    const result = await service.triggerOnboarding(orgId, input, HR_ACTOR);
    const ghEntry = result.ledgerEntries.find(
      (e) => e.provider === "GITHUB_ORG",
    );
    expect(ghEntry).toBeDefined();
    if (!ghEntry) return;

    stageTwoCalls.length = 0;
    onboardingRepo.setEntryStatusForTest(
      orgId,
      ghEntry.id,
      "FAILED",
      "Timeout",
    );

    const settled = await Promise.allSettled([
      service.retryLedgerEntry(orgId, ghEntry.id, INFRA_ACTOR),
      service.retryLedgerEntry(orgId, ghEntry.id, HR_ACTOR),
    ]);
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === "rejected") {
      expect(rejected[0].reason).toBeInstanceOf(StateTransitionError);
    }
    expect(stageTwoCalls).toEqual([result.subject.id]);
  });
});
