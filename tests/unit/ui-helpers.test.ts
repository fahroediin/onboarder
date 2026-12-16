import { describe, expect, it } from "vitest";
import {
  formatDateTimeId,
  getVisibleNavTabs,
  parseBatchOffboardInput,
  requiresGithubUsername,
  requiresGoogleAccountEmail,
  translateLedgerStatus,
  translateSubjectStatus,
  validateOnboardingFormInput,
} from "../../src/client/lib/ui-helpers.ts";

describe("parseBatchOffboardInput", () => {
  it("parses pipe-delimited name and date alongside plain lines", () => {
    const parsed = parseBatchOffboardInput("Andi | 2026-12-31\nBudi");
    expect(parsed).toEqual([
      { query: "Andi", effectiveAt: "2026-12-31" },
      { query: "Budi", effectiveAt: undefined },
    ]);
  });

  it("ignores blank lines, trims fields, and applies shared effectiveAt fallback", () => {
    const parsed = parseBatchOffboardInput(
      "\n  andi@example.com  |  2026-12-20 \n\n  Siti Rahma  \n",
      "2026-12-31",
    );
    expect(parsed).toEqual([
      { query: "andi@example.com", effectiveAt: "2026-12-20" },
      { query: "Siti Rahma", effectiveAt: "2026-12-31" },
    ]);
  });
});

describe("template requirement helpers", () => {
  it("requires githubUsername whenever selected template includes GITHUB_ORG", () => {
    expect(
      requiresGithubUsername({
        requiredAccounts: ["MAIL_ROUNDCUBE", "GITHUB_ORG", "SOP_EMAIL"],
      }),
    ).toBe(true);
    expect(
      requiresGithubUsername({
        requiredAccounts: ["MAIL_ROUNDCUBE", "GOOGLE_DRIVE", "SOP_EMAIL"],
      }),
    ).toBe(false);
    expect(requiresGithubUsername(null)).toBe(false);
  });

  it("detects googleAccountEmail requirement from GOOGLE_DRIVE", () => {
    expect(
      requiresGoogleAccountEmail({
        requiredAccounts: ["MAIL_ROUNDCUBE", "GOOGLE_DRIVE"],
      }),
    ).toBe(true);
    expect(
      requiresGoogleAccountEmail({
        requiredAccounts: ["MAIL_ROUNDCUBE"],
      }),
    ).toBe(false);
  });

  it("validates onboarding form requiring githubUsername for GITHUB_ORG templates", () => {
    const devTemplate = {
      requiredAccounts: ["MAIL_ROUNDCUBE", "GITHUB_ORG", "SOP_EMAIL"],
    };
    const missingGithub = validateOnboardingFormInput(
      {
        fullName: "Andi Wijaya",
        division: "TECH",
        roleCode: "DEV-BE",
        githubUsername: "   ",
      },
      devTemplate,
    );
    expect(missingGithub).toContain("Username GitHub");

    const validGithub = validateOnboardingFormInput(
      {
        fullName: "Andi Wijaya",
        division: "TECH",
        roleCode: "DEV-BE",
        githubUsername: "andiwijaya",
      },
      devTemplate,
    );
    expect(validGithub).toBeNull();
  });
});

describe("role-based navigation and status labels", () => {
  it("returns expected visible tabs per role", () => {
    expect(getVisibleNavTabs("HR")).toEqual([
      "monitoring",
      "onboarding",
      "offboarding",
    ]);
    expect(getVisibleNavTabs("INFRA")).toEqual(["infra", "monitoring"]);
    expect(getVisibleNavTabs("ADMIN")).toEqual([
      "monitoring",
      "onboarding",
      "offboarding",
      "infra",
      "templates",
      "connectors",
    ]);
  });

  it("maps statuses to Bahasa Indonesia without emoji or em dash", () => {
    const subjectLabel = translateSubjectStatus("OFFBOARDING_IN_PROGRESS");
    const ledgerLabel = translateLedgerStatus("REVOCATION_PENDING");
    expect(subjectLabel.length).toBeGreaterThan(0);
    expect(ledgerLabel.length).toBeGreaterThan(0);
    expect(subjectLabel).not.toContain("—");
    expect(ledgerLabel).not.toContain("—");
  });
});

describe("formatDateTimeId", () => {
  it("formats YYYY-MM-DD date-only strings at 17.00 WIB instead of 07.00 UTC midnight", () => {
    const formatted = formatDateTimeId("2026-12-31");
    expect(formatted).toContain("31");
    expect(formatted).toContain("2026");
    expect(formatted).toContain("17.00 WIB");
    expect(formatted).not.toContain("07.00");
  });

  it("formats full ISO timestamps and handles null/empty values", () => {
    expect(formatDateTimeId(null)).toBe("Belum ditentukan");
    const isoFormatted = formatDateTimeId("2026-12-31T10:00:00.000Z");
    expect(isoFormatted).toContain("31");
    expect(isoFormatted).toContain("2026");
  });
});
