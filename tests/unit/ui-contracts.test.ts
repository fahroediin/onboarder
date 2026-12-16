import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiClientError, requestJson } from "../../src/client/lib/api-core.ts";
import {
  auditLogSchema,
  cancelOffboardResSchema,
} from "../../src/client/lib/api-schemas.ts";
import {
  buildConnectorPayload,
  initialConnectorValues,
  resetPmProviderValues,
} from "../../src/client/lib/connector-form.ts";
import type { MaskedConnectorConfig } from "../../src/client/lib/types.ts";

function makeConnector(
  overrides: Partial<MaskedConnectorConfig>,
): MaskedConnectorConfig {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organizationId: "22222222-2222-4222-8222-222222222222",
    provider: "GITHUB_ORG",
    executionMode: "AUTO_API",
    pmProvider: null,
    isEnabled: true,
    publicConfig: {},
    hasSecret: true,
    secretPreview: "****1234",
    updatedBy: null,
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
    ...overrides,
  };
}

describe("backend response schema contracts", () => {
  it("parses real auditLogs row with actorType/actorId and no actorRole", () => {
    const parsed = auditLogSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      organizationId: "22222222-2222-4222-8222-222222222222",
      actorType: "USER",
      actorId: "44444444-4444-4444-8444-444444444444",
      action: "ONBOARDING_TRIGGERED",
      entityType: "access_subject",
      entityId: "55555555-5555-4555-8555-555555555555",
      metadata: { division: "TECH" },
      createdAt: "2026-12-15T01:00:00.000Z",
    });
    expect(parsed.actorType).toBe("USER");
    expect(parsed.actorId).toBe("44444444-4444-4444-8444-444444444444");
  });

  it("parses cancel scheduled offboard response without previousJobId", () => {
    const parsed = cancelOffboardResSchema.parse({
      subject: {
        id: "55555555-5555-4555-8555-555555555555",
        organizationId: "22222222-2222-4222-8222-222222222222",
        externalSubjectKey: null,
        fullName: "Budi Santoso",
        personalEmail: null,
        companyEmail: "budi@example.com",
        googleAccountEmail: null,
        githubUsername: null,
        division: "TECH",
        roleCode: "QA-ENG",
        status: "ACTIVE",
        offboardEffectiveAt: null,
        offboardJobId: null,
        slaReminderSentAt: null,
        createdAt: "2026-12-15T00:00:00.000Z",
        updatedAt: "2026-12-15T01:00:00.000Z",
      },
      ledgerEntries: [],
    });
    expect(parsed.subject.status).toBe("ACTIVE");
    expect(parsed.ledgerEntries).toEqual([]);
  });
});

describe("connector form round-trip alignment", () => {
  it("preserves GITHUB_ORG org and apiBaseUrl across load and save", () => {
    const existing = makeConnector({
      provider: "GITHUB_ORG",
      publicConfig: {
        org: "engineering",
        apiBaseUrl: "https://github.enterprise.local/api/v3",
      },
    });
    const values = initialConnectorValues("GITHUB_ORG", existing);
    const payload = buildConnectorPayload(values);
    expect(payload["publicConfig"]).toEqual({
      org: "engineering",
      apiBaseUrl: "https://github.enterprise.local/api/v3",
    });
  });

  it("preserves JIRA orgId, baseUrl, and projectKey across load and save", () => {
    const existing = makeConnector({
      provider: "PM_TOOL",
      pmProvider: "JIRA",
      publicConfig: {
        deployment: "cloud",
        orgId: "org-jira-1",
        baseUrl: "https://company.atlassian.net",
        projectKey: "CORE",
      },
    });
    const values = initialConnectorValues("PM_TOOL", existing);
    const payload = buildConnectorPayload(values);
    expect(payload["pmProvider"]).toBe("JIRA");
    expect(payload["publicConfig"]).toEqual({
      deployment: "cloud",
      orgId: "org-jira-1",
      baseUrl: "https://company.atlassian.net",
      projectKey: "CORE",
    });
  });

  it("preserves TRELLO workspace, boardId, and board across load and save", () => {
    const existing = makeConnector({
      provider: "PM_TOOL",
      pmProvider: "TRELLO",
      publicConfig: {
        workspace: "company-workspace",
        boardId: "board-123",
        board: "Core Board",
      },
    });
    const values = initialConnectorValues("PM_TOOL", existing);
    const payload = buildConnectorPayload(values);
    expect(payload["pmProvider"]).toBe("TRELLO");
    expect(payload["publicConfig"]).toEqual({
      workspace: "company-workspace",
      boardId: "board-123",
      board: "Core Board",
    });
  });

  it("preserves HULY workspace, baseUrl, and notes across load and save", () => {
    const existing = makeConnector({
      provider: "PM_TOOL",
      pmProvider: "HULY",
      executionMode: "MANUAL_TASK",
      publicConfig: {
        workspace: "Engineering",
        baseUrl: "https://huly.example.com",
        notes: "Manual queue",
      },
    });
    const values = initialConnectorValues("PM_TOOL", existing);
    const payload = buildConnectorPayload(values);
    expect(payload["pmProvider"]).toBe("HULY");
    expect(payload["publicConfig"]).toEqual({
      workspace: "Engineering",
      baseUrl: "https://huly.example.com",
      notes: "Manual queue",
    });
  });

  it("preserves unrendered operational publicConfig keys across load and save", () => {
    const gh = makeConnector({
      provider: "GITHUB_ORG",
      publicConfig: { org: "company-org", teamIdMap: { "backend-core": 42 } },
    });
    expect(
      buildConnectorPayload(initialConnectorValues("GITHUB_ORG", gh))[
        "publicConfig"
      ],
    ).toEqual({
      org: "company-org",
      teamIdMap: { "backend-core": 42 },
    });

    const drive = makeConnector({
      provider: "GOOGLE_DRIVE",
      publicConfig: {
        clientId: "cid-1",
        redirectUri: "https://onboarder.example.com/cb",
        allowCompanyEmailFallback: true,
        supportsAllDrives: true,
        tokenUrl: "https://oauth2.example.test/token",
        driveBaseUrl: "https://drive.example.test",
      },
    });
    expect(
      buildConnectorPayload(initialConnectorValues("GOOGLE_DRIVE", drive))[
        "publicConfig"
      ],
    ).toEqual({
      clientId: "cid-1",
      redirectUri: "https://onboarder.example.com/cb",
      allowCompanyEmailFallback: true,
      supportsAllDrives: true,
      tokenUrl: "https://oauth2.example.test/token",
      driveBaseUrl: "https://drive.example.test",
    });

    const sop = makeConnector({
      provider: "SOP_EMAIL",
      publicConfig: {
        smtpHost: "mail.example.com",
        fromEmail: "ops@example.com",
        smtpPort: 465,
        smtpSecure: true,
        fromName: "People Ops",
        smtpUser: "mailer",
      },
    });
    expect(
      buildConnectorPayload(initialConnectorValues("SOP_EMAIL", sop))[
        "publicConfig"
      ],
    ).toEqual({
      smtpHost: "mail.example.com",
      fromEmail: "ops@example.com",
      smtpPort: 465,
      smtpSecure: true,
      fromName: "People Ops",
      smtpUser: "mailer",
    });
  });

  it("resets PM fields and executionMode when switching pmProvider without leaking Huly values", () => {
    const existingHuly = makeConnector({
      provider: "PM_TOOL",
      pmProvider: "HULY",
      executionMode: "MANUAL_TASK",
      publicConfig: {
        workspace: "Engineering",
        baseUrl: "https://huly.example.com",
        notes: "Manual queue",
      },
    });
    const hulyValues = initialConnectorValues("PM_TOOL", existingHuly);
    const jiraValues = resetPmProviderValues(hulyValues, "JIRA");
    expect(jiraValues.pmProvider).toBe("JIRA");
    expect(jiraValues.executionMode).toBe("AUTO_API");
    expect(jiraValues.fieldA).toBe("");
    expect(jiraValues.fieldB).toBe("");
    expect(jiraValues.fieldC).toBe("");

    const payload = buildConnectorPayload({
      ...jiraValues,
      fieldB: "https://company.atlassian.net",
      fieldC: "CORE",
    });
    expect(payload["publicConfig"]).toEqual({
      deployment: "cloud",
      baseUrl: "https://company.atlassian.net",
      projectKey: "CORE",
    });
  });

  it("wraps non-JSON HTTP error responses in ApiClientError instead of throwing SyntaxError", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<html>502 Bad Gateway</html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    );
    try {
      await expect(
        requestJson("/api/onboarding", z.object({ ok: z.boolean() })),
      ).rejects.toMatchObject({
        name: "ApiClientError",
        status: 502,
        code: "HTTP_ERROR",
      });
      await expect(
        Promise.resolve().then(() => {
          throw new ApiClientError(502, "HTTP_ERROR", "x");
        }),
      ).rejects.toBeInstanceOf(ApiClientError);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
