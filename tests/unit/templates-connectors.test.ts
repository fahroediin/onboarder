import { describe, expect, it } from "vitest";
import { z } from "zod";
import { decryptSecret } from "../../src/server/config/crypto";
import {
  buildTemplatesConnectorsHarness,
  createJsonClient,
  loginAsTestUser,
  SAMPLE_TECH_BE_BUNDLE,
  TEST_ENCRYPTION_KEY,
} from "../helpers/fakes";

describe("Role/Division SOP Templates", () => {
  it("upserts, enforces RBAC, queries by division/role, and deletes a TECH/DEV-BE bundle", async () => {
    const { app, orgId, templatesService } = buildTemplatesConnectorsHarness();
    const admin = createJsonClient(
      app,
      await loginAsTestUser(app, "admin@example.com"),
    );
    const hr = createJsonClient(
      app,
      await loginAsTestUser(app, "hr@example.com"),
    );
    const infra = createJsonClient(
      app,
      await loginAsTestUser(app, "infra@example.com"),
    );

    expect((await app.request("/api/templates")).status).toBe(401);
    expect((await infra("GET", "/api/templates")).status).toBe(403);
    expect(
      (await hr("PUT", "/api/templates", SAMPLE_TECH_BE_BUNDLE)).status,
    ).toBe(403);

    const upsertRes = await admin(
      "PUT",
      "/api/templates",
      SAMPLE_TECH_BE_BUNDLE,
    );
    expect(upsertRes.status).toBe(200);
    const { template } = z
      .object({
        template: z.object({
          id: z.string().uuid(),
          division: z.string(),
          roleCode: z.string(),
          requiredAccounts: z.array(z.string()),
          driveFolders: z.array(z.object({ permissionRole: z.string() })),
          sopLinks: z.array(z.object({ kind: z.string() })),
        }),
      })
      .parse(await upsertRes.json());
    expect(template.division).toBe("TECH");
    expect(template.roleCode).toBe("DEV-BE");
    expect(template.requiredAccounts).toEqual(
      expect.arrayContaining(["MAIL_ROUNDCUBE", "OUTSYSTEMS", "FORTIGATE_VPN"]),
    );
    expect(template.driveFolders).toHaveLength(2);
    expect(template.sopLinks).toHaveLength(3);

    expect((await hr("GET", "/api/templates")).status).toBe(200);
    const byKey = await templatesService.getByDivisionRole(
      orgId,
      "tech",
      "dev-be",
    );
    expect(byKey?.id).toBe(template.id);

    expect((await admin("DELETE", "/api/templates/not-a-uuid")).status).toBe(
      400,
    );
    expect((await hr("DELETE", `/api/templates/${template.id}`)).status).toBe(
      403,
    );
    expect(
      (await admin("DELETE", `/api/templates/${template.id}`)).status,
    ).toBe(200);
    expect(
      (await admin("DELETE", `/api/templates/${template.id}`)).status,
    ).toBe(404);
  });

  it("rejects invalid or non-HTTP(S) SOP link URLs and unknown requiredAccounts with 400", async () => {
    const { app } = buildTemplatesConnectorsHarness();
    const admin = createJsonClient(
      app,
      await loginAsTestUser(app, "admin@example.com"),
    );

    const badRes = await admin("PUT", "/api/templates", {
      division: "TECH",
      roleCode: "DEV-FE",
      displayName: "Frontend",
      requiredAccounts: ["INVALID_ACCOUNT"],
      sopLinks: [{ title: "Bad", url: "not-a-url", kind: "DRIVE" }],
    });
    expect(badRes.status).toBe(400);
    expect(await badRes.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });

    const jsLinkRes = await admin("PUT", "/api/templates", {
      division: "TECH",
      roleCode: "DEV-FE",
      displayName: "Frontend",
      requiredAccounts: ["SOP_EMAIL"],
      sopLinks: [{ title: "XSS", url: "javascript:alert(1)", kind: "DRIVE" }],
    });
    expect(jsLinkRes.status).toBe(400);
    expect(await jsLinkRes.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });
});

describe("Encrypted Connector Configurations", () => {
  it("encrypts secrets, masks on read, and preserves existing secrets on partial updates", async () => {
    const { app, orgId, connectorsRepo, connectorsService } =
      buildTemplatesConnectorsHarness();
    const admin = createJsonClient(
      app,
      await loginAsTestUser(app, "admin@example.com"),
    );
    const hr = createJsonClient(
      app,
      await loginAsTestUser(app, "hr@example.com"),
    );
    const put = (provider: string, body: unknown) =>
      admin("PUT", `/api/admin/connectors/${provider}`, body);

    expect((await hr("GET", "/api/admin/connectors")).status).toBe(403);
    expect((await put("UNKNOWN", { isEnabled: true })).status).toBe(400);
    expect(
      (
        await put("GITHUB_ORG", {
          executionMode: "AUTO_API",
          publicConfig: { org: "company-org" },
          secrets: { githubToken: "ghp_supersecret_token_1234" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put("SOP_EMAIL", {
          executionMode: "AUTO_API",
          publicConfig: { smtpHost: "smtp.example.com", smtpPort: 587 },
          secrets: { smtpPass: "smtp-secret-pass-9876" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put("GOOGLE_DRIVE", {
          executionMode: "AUTO_API",
          publicConfig: { clientId: "cid-1" },
          secrets: { googleRefreshToken: "1//refresh-token-5678" },
        })
      ).status,
    ).toBe(200);

    const storedGh = await connectorsRepo.findByProvider(orgId, "GITHUB_ORG");
    expect(storedGh?.encryptedSecrets).toBeTruthy();
    expect(storedGh?.encryptedSecrets).not.toContain(
      "ghp_supersecret_token_1234",
    );
    expect(
      JSON.parse(
        decryptSecret(storedGh?.encryptedSecrets ?? "", TEST_ENCRYPTION_KEY),
      ),
    ).toEqual({ githubToken: "ghp_supersecret_token_1234" });

    const listRes = await admin("GET", "/api/admin/connectors");
    expect(listRes.status).toBe(200);
    const rawText = await listRes.text();
    expect(rawText).not.toContain("ghp_supersecret_token_1234");
    expect(rawText).not.toContain("smtp-secret-pass-9876");
    expect(rawText).not.toContain("1//refresh-token-5678");
    expect(rawText).not.toContain("encryptedSecrets");
    expect(JSON.parse(rawText)).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({
          provider: "GITHUB_ORG",
          hasSecret: true,
          secretPreview: "****1234",
        }),
      ]),
    });

    expect(
      (
        await put("GITHUB_ORG", {
          executionMode: "AUTO_API",
          publicConfig: { org: "company-org-renamed" },
          secrets: { githubToken: "" },
        })
      ).status,
    ).toBe(200);
    const decrypted = await connectorsService.getDecryptedConnectorConfig(
      orgId,
      "GITHUB_ORG",
    );
    expect(decrypted?.config.publicConfig).toEqual({
      org: "company-org-renamed",
    });
    expect(decrypted?.secrets).toEqual({
      githubToken: "ghp_supersecret_token_1234",
    });
  });

  it("validates PM_TOOL discriminated union across HULY, JIRA, and TRELLO", async () => {
    const { app, orgId, connectorsService } = buildTemplatesConnectorsHarness();
    const admin = createJsonClient(
      app,
      await loginAsTestUser(app, "admin@example.com"),
    );
    const putPm = (body: unknown) =>
      admin("PUT", "/api/admin/connectors/PM_TOOL", body);

    const hulyRes = await putPm({
      pmProvider: "HULY",
      publicConfig: { workspace: "Engineering" },
    });
    expect(hulyRes.status).toBe(200);
    expect(await hulyRes.json()).toMatchObject({
      connector: { executionMode: "MANUAL_TASK", pmProvider: "HULY" },
    });

    const jiraMissing = await putPm({
      pmProvider: "JIRA",
      executionMode: "AUTO_API",
      publicConfig: {
        deployment: "cloud",
        baseUrl: "https://company.atlassian.net",
        projectKey: "CORE",
      },
    });
    expect(jiraMissing.status).toBe(400);

    const jiraOk = await putPm({
      pmProvider: "JIRA",
      executionMode: "AUTO_API",
      publicConfig: {
        deployment: "cloud",
        baseUrl: "https://company.atlassian.net",
        orgId: "org-123",
        projectKey: "CORE",
      },
      secrets: { pmApiToken: "jira-token-4321" },
    });
    expect(jiraOk.status).toBe(200);

    const trelloBad = await putPm({
      pmProvider: "TRELLO",
      publicConfig: { workspace: "People Ops" },
      secrets: { apiKey: "trello-key-only" },
    });
    expect(trelloBad.status).toBe(400);

    const trelloOk = await putPm({
      pmProvider: "TRELLO",
      publicConfig: { workspace: "People Ops", board: "Onboarding Board" },
      secrets: { apiKey: "trello-key-1111", apiToken: "trello-token-2222" },
    });
    expect(trelloOk.status).toBe(200);

    const trello = await connectorsService.getDecryptedConnectorConfig(
      orgId,
      "PM_TOOL",
    );
    expect(trello?.config.pmProvider).toBe("TRELLO");
    expect(trello?.secrets).toMatchObject({
      apiKey: "trello-key-1111",
      apiToken: "trello-token-2222",
    });

    const jsHulyRes = await putPm({
      pmProvider: "HULY",
      publicConfig: { baseUrl: "javascript:alert(1)" },
    });
    expect(jsHulyRes.status).toBe(400);
    expect(await jsHulyRes.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });

    const jsJiraRes = await putPm({
      pmProvider: "JIRA",
      executionMode: "AUTO_API",
      publicConfig: {
        deployment: "cloud",
        baseUrl: "javascript:alert(1)",
        projectKey: "CORE",
      },
      secrets: { pmApiToken: "jira-token-4321" },
    });
    expect(jsJiraRes.status).toBe(400);
    expect(await jsJiraRes.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });
});
