import { describe, expect, it } from "vitest";
import {
  StateTransitionError,
  ValidationError,
} from "../../src/server/shared/errors";
import {
  ADMIN_ACTOR,
  indexTechBeEntries,
  setupTechBeInfraHarness,
  triggerTechBeEpisode,
} from "../helpers/infra-tasks-harness";
import { INFRA_ACTOR } from "../helpers/onboarding-harness";

describe("InfraTasksService & Manual Provision/Revocation Flow", () => {
  it("completes MAIL_ROUNDCUBE provision with valid companyEmail, updates subject, and dispatches Stage 2", async () => {
    const harness = await setupTechBeInfraHarness();

    const episode = await triggerTechBeEpisode(harness, {
      externalSubjectKey: "EMP-7001",
      fullName: "Raka Pratama",
      personalEmail: "raka@gmail.com",
    });

    const mailEntry = episode.ledgerEntries.find(
      (e) => e.provider === "MAIL_ROUNDCUBE",
    );
    expect(mailEntry).toBeDefined();
    if (!mailEntry) return;

    await expect(
      harness.infraTasksService.completeProvisionTask(
        harness.orgId,
        mailEntry.id,
        {},
        INFRA_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      harness.infraTasksService.completeProvisionTask(
        harness.orgId,
        mailEntry.id,
        { companyEmail: "raka@gmail.com" },
        INFRA_ACTOR,
      ),
    ).rejects.toThrow(/example\.com/i);

    const completed = await harness.infraTasksService.completeProvisionTask(
      harness.orgId,
      mailEntry.id,
      {
        companyEmail: "Raka.Pratama@example.com",
        evidenceNote: "Created Roundcube mailbox",
      },
      INFRA_ACTOR,
    );

    expect(completed.entry.status).toBe("PROVISIONED");
    expect(completed.entry.externalIdentifier).toBe("raka.pratama@example.com");
    expect(completed.entry.evidenceNote).toBe("Created Roundcube mailbox");
    expect(completed.entry.provisionedAt).toBeInstanceOf(Date);
    expect(completed.subject.companyEmail).toBe("raka.pratama@example.com");
    expect(completed.subject.status).toBe("ONBOARDING_STAGE_2");
    expect(harness.stageTwoCalls).toEqual([episode.subject.id]);

    const detail = await harness.onboardingService.getSubjectDetail(
      harness.orgId,
      episode.subject.id,
    );
    expect(
      detail.ledgerEntries
        .filter((e) => e.stage === 2)
        .every((e) => e.status === "PENDING_EXECUTION"),
    ).toBe(true);
  });

  it("stores externalIdentifier and evidenceNote on OUTSYSTEMS/FORTIGATE_VPN and reaches ACTIVE only when last required entry is PROVISIONED", async () => {
    const harness = await setupTechBeInfraHarness();

    const episode = await triggerTechBeEpisode(harness, {
      externalSubjectKey: "EMP-7002",
      fullName: "Tania Wijaya",
    });

    const { mail, outsystems, vpn, pm, gh, drive, sop } = indexTechBeEntries(
      episode.ledgerEntries,
    );

    await harness.infraTasksService.completeProvisionTask(
      harness.orgId,
      mail.id,
      { companyEmail: "tania@example.com" },
      INFRA_ACTOR,
    );

    const osDone = await harness.infraTasksService.completeProvisionTask(
      harness.orgId,
      outsystems.id,
      {
        externalIdentifier: "tania.os",
        evidenceNote: "OutSystems Developer role granted",
      },
      INFRA_ACTOR,
    );
    expect(osDone.entry.status).toBe("PROVISIONED");
    expect(osDone.entry.externalIdentifier).toBe("tania.os");
    expect(osDone.entry.evidenceNote).toBe("OutSystems Developer role granted");
    expect(osDone.subject.status).toBe("ONBOARDING_STAGE_2");

    const vpnDone = await harness.infraTasksService.completeProvisionTask(
      harness.orgId,
      vpn.id,
      {
        externalIdentifier: "vpn-tania",
        evidenceNote: "FortiGate VPN user + token assigned",
      },
      INFRA_ACTOR,
    );
    expect(vpnDone.entry.status).toBe("PROVISIONED");
    expect(vpnDone.entry.externalIdentifier).toBe("vpn-tania");
    expect(vpnDone.subject.status).toBe("ONBOARDING_STAGE_2");

    await expect(
      harness.infraTasksService.completeProvisionTask(
        harness.orgId,
        gh.id,
        { externalIdentifier: "tania-dev" },
        INFRA_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);

    for (const id of [drive.id, sop.id]) {
      harness.onboardingRepo.setEntryStatusForTest(
        harness.orgId,
        id,
        "PROVISIONED",
      );
    }
    harness.onboardingRepo.setEntryStatusForTest(
      harness.orgId,
      gh.id,
      "FAILED",
      "GitHub 502",
    );

    const pmDone = await harness.infraTasksService.completeProvisionTask(
      harness.orgId,
      pm.id,
      {
        externalIdentifier: "tania@example.com",
        evidenceNote: "Invited to Huly",
      },
      INFRA_ACTOR,
    );
    expect(pmDone.subject.status).toBe("ONBOARDING_STAGE_2");

    const ghOverride = await harness.infraTasksService.completeProvisionTask(
      harness.orgId,
      gh.id,
      {
        externalIdentifier: "tania-dev",
        evidenceNote: "Invited manually in GitHub UI",
      },
      INFRA_ACTOR,
    );
    expect(ghOverride.entry.status).toBe("PROVISIONED");
    expect(ghOverride.entry.lastError).toBeNull();
    expect(ghOverride.subject.status).toBe("ACTIVE");
  });

  it("confirms manual revocation across providers and transitions to OFFBOARDED only when 100% are REVOKED", async () => {
    const harness = await setupTechBeInfraHarness();

    const episode = await triggerTechBeEpisode(harness, {
      externalSubjectKey: "EMP-7003",
      fullName: "Hendra Kusuma",
      companyEmail: "hendra@example.com",
    });

    harness.onboardingRepo.setSubjectStatusForTest(
      harness.orgId,
      episode.subject.id,
      "OFFBOARDING_IN_PROGRESS",
    );
    for (const entry of episode.ledgerEntries) {
      harness.onboardingRepo.setEntryStatusForTest(
        harness.orgId,
        entry.id,
        "REVOCATION_PENDING",
      );
    }

    const {
      mail,
      outsystems,
      vpn,
      pm: huly,
      gh,
      drive,
      sop,
    } = indexTechBeEntries(episode.ledgerEntries);

    await expect(
      harness.infraTasksService.completeRevocationTask(
        harness.orgId,
        gh.id,
        {},
        INFRA_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);

    for (const id of [drive.id, sop.id]) {
      harness.onboardingRepo.setEntryStatusForTest(
        harness.orgId,
        id,
        "REVOKED",
      );
    }
    harness.onboardingRepo.setEntryStatusForTest(
      harness.orgId,
      gh.id,
      "REVOCATION_FAILED",
      "GitHub API timeout",
    );

    for (const entry of [mail, outsystems, vpn]) {
      const res = await harness.infraTasksService.completeRevocationTask(
        harness.orgId,
        entry.id,
        { evidenceNote: `Revoked ${entry.provider}` },
        INFRA_ACTOR,
      );
      expect(res.entry.status).toBe("REVOKED");
      expect(res.entry.revokedAt).toBeInstanceOf(Date);
      expect(res.subject.status).toBe("OFFBOARDING_IN_PROGRESS");
    }

    const ghRevoked = await harness.infraTasksService.completeRevocationTask(
      harness.orgId,
      gh.id,
      { evidenceNote: "Removed manually from GitHub org" },
      INFRA_ACTOR,
    );
    expect(ghRevoked.entry.status).toBe("REVOKED");
    expect(ghRevoked.subject.status).toBe("OFFBOARDING_IN_PROGRESS");

    const hulyRevoked = await harness.infraTasksService.completeRevocationTask(
      harness.orgId,
      huly.id,
      { evidenceNote: "Removed from Huly workspace" },
      INFRA_ACTOR,
    );
    expect(hulyRevoked.entry.status).toBe("REVOKED");
    expect(hulyRevoked.subject.status).toBe("OFFBOARDED");
  });

  it("rejects ADMIN completeProvisionTask on a REVOCATION_SCHEDULED entry with StateTransitionError", async () => {
    const harness = await setupTechBeInfraHarness();
    const episode = await triggerTechBeEpisode(harness, {
      externalSubjectKey: "EMP-7005",
      fullName: "Bagas Aditya",
      companyEmail: "bagas@example.com",
    });
    const { outsystems } = indexTechBeEntries(episode.ledgerEntries);

    harness.onboardingRepo.setSubjectStatusForTest(
      harness.orgId,
      episode.subject.id,
      "OFFBOARDING_SCHEDULED",
    );
    harness.onboardingRepo.setEntryStatusForTest(
      harness.orgId,
      outsystems.id,
      "REVOCATION_SCHEDULED",
    );

    await expect(
      harness.infraTasksService.completeProvisionTask(
        harness.orgId,
        outsystems.id,
        { externalIdentifier: "should-not-corrupt" },
        ADMIN_ACTOR,
      ),
    ).rejects.toBeInstanceOf(StateTransitionError);

    const detail = await harness.onboardingService.getSubjectDetail(
      harness.orgId,
      episode.subject.id,
    );
    expect(
      detail.ledgerEntries.find((e) => e.id === outsystems.id)?.status,
    ).toBe("REVOCATION_SCHEDULED");
  });
});
