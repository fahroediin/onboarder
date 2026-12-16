import { describe, expect, it } from "vitest";
import { createGithubAdapter } from "../../src/server/features/connectors/adapters/github.adapter.ts";
import { createGoogleDriveAdapter } from "../../src/server/features/connectors/adapters/google-drive.adapter.ts";
import {
  jsonResponse,
  makeConfig,
  makeProvisionReq,
  makeRevokeReq,
} from "../helpers/adapters-fake.ts";

describe("GitHub Org Adapter", () => {
  it("resolves githubUsername, invites to org with team_ids, and revokes idempotently on 404", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (
        method === "GET" &&
        url === "https://api.github.com/users/budisantoso"
      ) {
        return jsonResponse({ id: 9001, login: "budisantoso" }, 200);
      }
      if (
        method === "GET" &&
        url === "https://api.github.com/orgs/company-org/teams/engineering"
      ) {
        return jsonResponse({ id: 101, slug: "engineering" }, 200);
      }
      if (
        method === "GET" &&
        url === "https://api.github.com/orgs/company-org/teams/backend-core"
      ) {
        return jsonResponse({ id: 102, slug: "backend-core" }, 200);
      }
      if (
        method === "POST" &&
        url === "https://api.github.com/orgs/company-org/invitations"
      ) {
        return jsonResponse({ id: 778899 }, 201);
      }
      if (
        method === "DELETE" &&
        url ===
          "https://api.github.com/orgs/company-org/memberships/budisantoso"
      ) {
        return new Response(null, { status: 404 });
      }
      return jsonResponse({ message: "Unexpected call" }, 500);
    };

    const adapter = createGithubAdapter({ fetchFn: fakeFetch });
    const connectorConfig = makeConfig("GITHUB_ORG", {
      publicConfig: { org: "company-org" },
      secrets: { githubToken: "ghp_secret_1234" },
    });

    const provRes = await adapter.provision(
      makeProvisionReq("GITHUB_ORG", { connectorConfig }),
    );
    expect(provRes).toEqual({
      mode: "AUTO_API",
      status: "PROVISIONED",
      externalIdentifier: "budisantoso|778899",
    });

    const inviteCall = calls.find((c) => c.method === "POST");
    expect(JSON.parse(inviteCall?.body ?? "{}")).toEqual({
      invitee_id: 9001,
      team_ids: [101, 102],
    });

    const revRes = await adapter.revoke(
      makeRevokeReq("GITHUB_ORG", "budisantoso|778899", { connectorConfig }),
    );
    expect(revRes).toEqual({ mode: "AUTO_API", status: "REVOKED" });
  });

  it("fails cleanly without throwing on malformed 2xx GitHub response JSON", async () => {
    const adapter = createGithubAdapter({
      fetchFn: async () => jsonResponse({ login: "missing-id" }, 200),
    });
    const connectorConfig = makeConfig("GITHUB_ORG", {
      publicConfig: { org: "company-org" },
      secrets: { githubToken: "ghp_secret_1234" },
    });

    const provRes = await adapter.provision(
      makeProvisionReq("GITHUB_ORG", { connectorConfig }),
    );
    expect(provRes.status).toBe("FAILED");
    if (provRes.status === "FAILED") {
      expect(provRes.errorMessage).toContain("id");
    }
  });
});

describe("Google Drive Adapter", () => {
  it("exchanges refresh token, shares each folder, stores permissionIds, and deletes on revoke", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url === "https://oauth2.googleapis.com/token") {
        return jsonResponse({ access_token: "ya29.access-token" }, 200);
      }
      if (
        url ===
        "https://www.googleapis.com/drive/v3/files/folder-work/permissions"
      ) {
        return jsonResponse({ id: "perm-work-1" }, 200);
      }
      if (
        url ===
        "https://www.googleapis.com/drive/v3/files/folder-sop/permissions"
      ) {
        return jsonResponse({ id: "perm-sop-2" }, 200);
      }
      if (
        method === "DELETE" &&
        (url ===
          "https://www.googleapis.com/drive/v3/files/folder-work/permissions/perm-work-1" ||
          url ===
            "https://www.googleapis.com/drive/v3/files/folder-sop/permissions/perm-sop-2")
      ) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ error: "unexpected" }, 500);
    };

    const adapter = createGoogleDriveAdapter({ fetchFn: fakeFetch });
    const connectorConfig = makeConfig("GOOGLE_DRIVE", {
      publicConfig: { clientId: "cid-1" },
      secrets: {
        clientSecret: "csecret-1",
        googleRefreshToken: "1//refresh-1",
      },
    });

    const provRes = await adapter.provision(
      makeProvisionReq("GOOGLE_DRIVE", { connectorConfig }),
    );
    expect(provRes).toEqual({
      mode: "AUTO_API",
      status: "PROVISIONED",
      externalIdentifier: "folder-work:perm-work-1,folder-sop:perm-sop-2",
    });

    const revRes = await adapter.revoke(
      makeRevokeReq(
        "GOOGLE_DRIVE",
        "folder-work:perm-work-1,folder-sop:perm-sop-2",
        {
          connectorConfig,
        },
      ),
    );
    expect(revRes).toEqual({ mode: "AUTO_API", status: "REVOKED" });
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(2);
  });

  it("fails explicitly when googleAccountEmail is missing or Google returns invalidSharingRequest", async () => {
    const adapter = createGoogleDriveAdapter({
      fetchFn: async (input) => {
        if (String(input) === "https://oauth2.googleapis.com/token") {
          return jsonResponse({ access_token: "ya29.access" }, 200);
        }
        return jsonResponse(
          {
            error: {
              code: 400,
              message: "Bad Request",
              errors: [{ reason: "invalidSharingRequest" }],
            },
          },
          400,
        );
      },
    });
    const connectorConfig = makeConfig("GOOGLE_DRIVE", {
      publicConfig: { clientId: "cid-1" },
      secrets: {
        clientSecret: "csecret-1",
        googleRefreshToken: "1//refresh-1",
      },
    });

    const missingEmailRes = await adapter.provision(
      makeProvisionReq("GOOGLE_DRIVE", {
        connectorConfig,
        subject: {
          ...makeProvisionReq("GOOGLE_DRIVE").subject,
          googleAccountEmail: null,
        },
      }),
    );
    expect(missingEmailRes.status).toBe("FAILED");
    if (missingEmailRes.status === "FAILED") {
      expect(missingEmailRes.errorMessage).toContain("googleAccountEmail");
    }

    const invalidSharingRes = await adapter.provision(
      makeProvisionReq("GOOGLE_DRIVE", { connectorConfig }),
    );
    expect(invalidSharingRes.status).toBe("FAILED");
    if (invalidSharingRes.status === "FAILED") {
      expect(invalidSharingRes.errorMessage).toContain("invalidSharingRequest");
    }
  });

  it("treats unprovisioned GOOGLE_DRIVE entry on revoke as REVOKED while failing if provisionedAt is set without externalIdentifier", async () => {
    const adapter = createGoogleDriveAdapter({
      fetchFn: async () => {
        throw new Error(
          "Should not call Google Drive API for unprovisioned entry",
        );
      },
    });

    const unprovisioned = makeRevokeReq("GOOGLE_DRIVE", null);
    unprovisioned.entry.provisionedAt = null;
    expect(await adapter.revoke(unprovisioned)).toMatchObject({
      mode: "AUTO_API",
      status: "REVOKED",
    });

    const missingIdAfterProvision = makeRevokeReq("GOOGLE_DRIVE", null, {
      connectorConfig: makeConfig("GOOGLE_DRIVE", {
        publicConfig: { clientId: "cid-1" },
        secrets: {
          clientSecret: "csecret-1",
          googleRefreshToken: "1//refresh-1",
        },
      }),
    });
    missingIdAfterProvision.entry.provisionedAt = new Date();
    expect(await adapter.revoke(missingIdAfterProvision)).toMatchObject({
      mode: "AUTO_API",
      status: "REVOCATION_FAILED",
    });
  });
});
