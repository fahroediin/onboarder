import { describe, expect, it, vi } from "vitest";
import { createManualTaskAdapter } from "../../src/server/features/connectors/adapters/manual-task.adapter.ts";
import { createPmToolAdapter } from "../../src/server/features/connectors/adapters/pm-tool.adapter.ts";
import { createSopEmailAdapter } from "../../src/server/features/connectors/adapters/sop-email.adapter.ts";
import { createAdapterRegistry } from "../../src/server/features/connectors/registry.ts";
import {
  jsonResponse,
  makeConfig,
  makeProvisionReq,
  makeRevokeReq,
} from "../helpers/adapters-fake.ts";

describe("PM Tool, SOP Email, Manual Task & Registry", () => {
  it("handles HULY MANUAL_TASK and TRELLO / JIRA REST API modes", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const adapter = createPmToolAdapter({
      fetchFn: async (input, init) => {
        calls.push({ url: String(input), method: init?.method ?? "GET" });
        if (String(input).includes("api.trello.com")) {
          return jsonResponse({ id: "trello-mem-1" }, 200);
        }
        return jsonResponse({ accountId: "jira-acc-42" }, 201);
      },
    });

    const hulyConfig = makeConfig("PM_TOOL", {
      executionMode: "MANUAL_TASK",
      pmProvider: "HULY",
      publicConfig: { workspace: "Engineering" },
    });
    expect(
      await adapter.provision(
        makeProvisionReq("PM_TOOL", { connectorConfig: hulyConfig }),
      ),
    ).toEqual({
      mode: "MANUAL_TASK",
      status: "PENDING_EXECUTION",
    });
    expect(
      await adapter.revoke(
        makeRevokeReq("PM_TOOL", null, { connectorConfig: hulyConfig }),
      ),
    ).toEqual({
      mode: "MANUAL_TASK",
      status: "REVOCATION_PENDING",
    });

    const trelloConfig = makeConfig("PM_TOOL", {
      executionMode: "AUTO_API",
      pmProvider: "TRELLO",
      publicConfig: { boardId: "board-99" },
      secrets: { apiKey: "tk-1", apiToken: "tt-1" },
    });
    expect(
      await adapter.provision(
        makeProvisionReq("PM_TOOL", { connectorConfig: trelloConfig }),
      ),
    ).toEqual({
      mode: "AUTO_API",
      status: "PROVISIONED",
      externalIdentifier: "trello-mem-1",
    });

    const jiraConfig = makeConfig("PM_TOOL", {
      executionMode: "AUTO_API",
      pmProvider: "JIRA",
      publicConfig: {
        deployment: "cloud",
        baseUrl: "https://company.atlassian.net",
        projectKey: "CORE",
      },
      secrets: { pmApiToken: "jira-tok" },
    });
    expect(
      await adapter.provision(
        makeProvisionReq("PM_TOOL", { connectorConfig: jiraConfig }),
      ),
    ).toEqual({
      mode: "AUTO_API",
      status: "PROVISIONED",
      externalIdentifier: "jira-acc-42",
    });
    expect(
      calls.some((c) =>
        c.url.includes("api.trello.com/1/boards/board-99/members"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.url === "https://company.atlassian.net/rest/api/3/user",
      ),
    ).toBe(true);
  });

  it("sends Indonesian SOP welcome email via Nodemailer transport and treats revoke as no-op", async () => {
    const sentEmails: Array<{
      host: string;
      to: string;
      text: string;
      html: string;
    }> = [];
    const adapter = createSopEmailAdapter({
      createTransport: (opts) => ({
        sendMail: async (mail) => {
          sentEmails.push({
            host: opts.host,
            to: mail.to,
            text: mail.text,
            html: mail.html,
          });
          return { messageId: "<msg-101@mail.example.com>" };
        },
      }),
    });

    const sopConfig = makeConfig("SOP_EMAIL", {
      publicConfig: { smtpHost: "mail.example.com", smtpPort: 587 },
      secrets: { smtpPass: "smtp-pass" },
    });
    expect(
      await adapter.provision(
        makeProvisionReq("SOP_EMAIL", { connectorConfig: sopConfig }),
      ),
    ).toEqual({
      mode: "AUTO_API",
      status: "PROVISIONED",
      externalIdentifier: "<msg-101@mail.example.com>",
    });
    expect(sentEmails[0]?.host).toBe("mail.example.com");
    expect(sentEmails[0]?.to).toBe("budi@example.com");
    expect(sentEmails[0]?.text).toContain("SOP Engineering");
    expect(sentEmails[0]?.text).toContain("Standar Git & PR");
    expect(sentEmails[0]?.html).toContain(
      "https://drive.google.com/drive/folders/sop-1",
    );

    const revRes = await adapter.revoke(
      makeRevokeReq("SOP_EMAIL", "<msg-101@mail.example.com>", {
        connectorConfig: sopConfig,
      }),
    );
    expect(revRes.status).toBe("REVOKED");
  });

  it("resolves manual tasks and connectors through AdapterRegistry", async () => {
    const manual = createManualTaskAdapter();
    expect(await manual.provision(makeProvisionReq("MAIL_ROUNDCUBE"))).toEqual({
      mode: "MANUAL_TASK",
      status: "PENDING_EXECUTION",
    });

    const registry = createAdapterRegistry({
      connectorsService: {
        getDecryptedConnectorConfig: vi.fn().mockResolvedValue(
          makeConfig("PM_TOOL", {
            executionMode: "MANUAL_TASK",
            pmProvider: "HULY",
          }),
        ),
      },
    });
    const roundcubeAdapter = await registry.resolve("org-1", "MAIL_ROUNDCUBE");
    expect(
      await roundcubeAdapter.provision(makeProvisionReq("MAIL_ROUNDCUBE")),
    ).toEqual({
      mode: "MANUAL_TASK",
      status: "PENDING_EXECUTION",
    });
    const pmAdapter = await registry.resolve("org-1", "PM_TOOL");
    expect(await pmAdapter.provision(makeProvisionReq("PM_TOOL"))).toEqual({
      mode: "MANUAL_TASK",
      status: "PENDING_EXECUTION",
    });
  });
});
