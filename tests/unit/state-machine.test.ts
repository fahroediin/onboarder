import { describe, expect, it } from "vitest";
import {
  ForbiddenError,
  StateTransitionError,
} from "../../src/server/shared/errors";
import {
  resolveSubjectRollupTransition,
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../src/server/shared/state-machine";

describe("state machine transitions", () => {
  it("blocks premature OFFBOARDED when any ledger entry is still open", () => {
    expect(() =>
      transitionSubjectStatus("OFFBOARDING_IN_PROGRESS", "OFFBOARDED", {
        actorRole: "INFRA",
        allEntriesRevoked: false,
      }),
    ).toThrow(/REVOKED/);
  });

  it("allows OFFBOARDED only when 100% of ledger entries are REVOKED", () => {
    expect(
      transitionSubjectStatus("OFFBOARDING_IN_PROGRESS", "OFFBOARDED", {
        actorRole: "SYSTEM",
        allEntriesRevoked: true,
      }),
    ).toBe("OFFBOARDED");
  });

  it("allows cancelling OFFBOARDING_SCHEDULED back to ACTIVE, but blocks cancelling OFFBOARDING_IN_PROGRESS", () => {
    expect(
      transitionSubjectStatus("OFFBOARDING_SCHEDULED", "ACTIVE", {
        actorRole: "HR",
      }),
    ).toBe("ACTIVE");
    expect(
      transitionSubjectStatus("OFFBOARDING_SCHEDULED", "ACTIVE", {
        actorRole: "ADMIN",
      }),
    ).toBe("ACTIVE");
    expect(
      transitionSubjectStatus("OFFBOARDING_SCHEDULED", "ACTIVE", {
        actorRole: "SYSTEM",
      }),
    ).toBe("ACTIVE");
    expect(() =>
      transitionSubjectStatus("OFFBOARDING_IN_PROGRESS", "ACTIVE", {
        actorRole: "HR",
      }),
    ).toThrow(StateTransitionError);
  });

  it("enforces subject onboarding stage progression and guards", () => {
    expect(
      transitionSubjectStatus("ONBOARDING_STAGE_1", "ONBOARDING_STAGE_2", {
        actorRole: "INFRA",
      }),
    ).toBe("ONBOARDING_STAGE_2");

    expect(() =>
      transitionSubjectStatus("ONBOARDING_STAGE_1", "ONBOARDING_STAGE_2", {
        actorRole: "HR",
      }),
    ).toThrow(ForbiddenError);

    expect(() =>
      transitionSubjectStatus("ONBOARDING_STAGE_2", "ACTIVE", {
        actorRole: "SYSTEM",
        allRequiredProvisioned: false,
      }),
    ).toThrow(StateTransitionError);

    expect(
      transitionSubjectStatus("ONBOARDING_STAGE_2", "ACTIVE", {
        actorRole: "SYSTEM",
        allRequiredProvisioned: true,
      }),
    ).toBe("ACTIVE");
  });

  it("enforces offboarding initiation and terminal OFFBOARDED rules", () => {
    expect(
      transitionSubjectStatus("ACTIVE", "OFFBOARDING_SCHEDULED", {
        actorRole: "HR",
      }),
    ).toBe("OFFBOARDING_SCHEDULED");

    expect(
      transitionSubjectStatus("ACTIVE", "OFFBOARDING_IN_PROGRESS", {
        actorRole: "HR",
      }),
    ).toBe("OFFBOARDING_IN_PROGRESS");

    expect(
      transitionSubjectStatus(
        "OFFBOARDING_SCHEDULED",
        "OFFBOARDING_IN_PROGRESS",
        {
          actorRole: "SYSTEM",
        },
      ),
    ).toBe("OFFBOARDING_IN_PROGRESS");

    expect(() =>
      transitionSubjectStatus("ACTIVE", "OFFBOARDING_IN_PROGRESS", {
        actorRole: "INFRA",
      }),
    ).toThrow(ForbiddenError);

    expect(() =>
      transitionSubjectStatus("OFFBOARDED", "ACTIVE", {
        actorRole: "ADMIN",
      }),
    ).toThrow(StateTransitionError);
  });

  it("rejects illegal ledger jump from PENDING_PREREQUISITE directly to PROVISIONED", () => {
    expect(() =>
      transitionLedgerStatus("PENDING_PREREQUISITE", "PROVISIONED", {
        actorRole: "SYSTEM",
      }),
    ).toThrow(StateTransitionError);
  });

  it("enforces valid ledger transitions and actor permissions", () => {
    expect(
      transitionLedgerStatus("PENDING_PREREQUISITE", "PENDING_EXECUTION", {
        actorRole: "SYSTEM",
      }),
    ).toBe("PENDING_EXECUTION");

    expect(
      transitionLedgerStatus("PENDING_EXECUTION", "PROVISIONED", {
        actorRole: "INFRA",
      }),
    ).toBe("PROVISIONED");

    expect(() =>
      transitionLedgerStatus("PENDING_EXECUTION", "PROVISIONED", {
        actorRole: "HR",
      }),
    ).toThrow(ForbiddenError);

    expect(
      transitionLedgerStatus("FAILED", "PENDING_EXECUTION", {
        actorRole: "HR",
      }),
    ).toBe("PENDING_EXECUTION");

    expect(
      transitionLedgerStatus("PROVISIONED", "REVOCATION_SCHEDULED", {
        actorRole: "HR",
      }),
    ).toBe("REVOCATION_SCHEDULED");

    expect(
      transitionLedgerStatus("REVOCATION_SCHEDULED", "PROVISIONED", {
        actorRole: "HR",
      }),
    ).toBe("PROVISIONED");

    expect(
      transitionLedgerStatus("REVOCATION_PENDING", "REVOKED", {
        actorRole: "INFRA",
      }),
    ).toBe("REVOKED");

    expect(() =>
      transitionLedgerStatus("REVOKED", "PROVISIONED", {
        actorRole: "ADMIN",
      }),
    ).toThrow(StateTransitionError);
  });

  it("evaluates canonical subject roll-up transitions cleanly", () => {
    expect(
      resolveSubjectRollupTransition("ONBOARDING_STAGE_2", [
        { status: "PROVISIONED" },
        { status: "FAILED", isRequired: false },
      ]),
    ).toBe("ACTIVE");

    expect(
      resolveSubjectRollupTransition("ONBOARDING_STAGE_2", [
        { status: "PROVISIONED" },
        { status: "PENDING_EXECUTION" },
      ]),
    ).toBeNull();

    expect(resolveSubjectRollupTransition("ONBOARDING_STAGE_2", [])).toBeNull();

    expect(
      resolveSubjectRollupTransition("OFFBOARDING_IN_PROGRESS", [
        { status: "REVOKED" },
        { status: "REVOKED" },
      ]),
    ).toBe("OFFBOARDED");

    expect(
      resolveSubjectRollupTransition("OFFBOARDING_IN_PROGRESS", [
        { status: "REVOKED" },
        { status: "REVOCATION_PENDING" },
      ]),
    ).toBeNull();

    expect(
      resolveSubjectRollupTransition("OFFBOARDING_SCHEDULED", [
        { status: "REVOKED" },
      ]),
    ).toBeNull();
  });
});
