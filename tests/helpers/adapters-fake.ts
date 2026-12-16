import type { DecryptedConnectorConfig } from "../../src/server/features/connectors/connectors.service.ts";
import type {
  ProvisionRequest,
  RevokeRequest,
} from "../../src/server/features/connectors/port.ts";
import type { ProviderCode } from "../../src/server/shared/types.ts";

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function makeConfig(
  provider: ProviderCode,
  overrides: Partial<DecryptedConnectorConfig["config"]> & {
    secrets?: Record<string, string>;
  } = {},
): DecryptedConnectorConfig {
  const { secrets = {}, ...configOverrides } = overrides;
  return {
    config: {
      id: "cfg-1",
      organizationId: "org-1",
      provider,
      executionMode: "AUTO_API",
      pmProvider: null,
      isEnabled: true,
      publicConfig: {},
      hasSecret: Object.keys(secrets).length > 0,
      secretPreview: "****1234",
      updatedBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...configOverrides,
    },
    secrets,
  };
}

export function makeProvisionReq(
  provider: ProviderCode,
  overrides: Partial<ProvisionRequest> = {},
): ProvisionRequest {
  return {
    organizationId: "org-1",
    subject: {
      id: "sub-1",
      fullName: "Budi Santoso",
      personalEmail: "budi@gmail.com",
      companyEmail: "budi@example.com",
      googleAccountEmail: "budi.workspace@example.com",
      githubUsername: "budisantoso",
      division: "TECH",
      roleCode: "DEV-BE",
    },
    entry: {
      id: "entry-1",
      provider,
      executionMode: "AUTO_API",
      targetResource: "resource",
      externalIdentifier: null,
      provisionedAt: null,
    },
    template: {
      division: "TECH",
      roleCode: "DEV-BE",
      displayName: "Backend Developer",
      githubTeams: ["engineering", "backend-core"],
      driveFolders: [
        {
          folderId: "folder-work",
          label: "Folder Kerja",
          category: "WORK",
          permissionRole: "writer",
        },
        {
          folderId: "folder-sop",
          label: "SOP Tech",
          category: "SOP",
          permissionRole: "reader",
        },
      ],
      pmTargets: [{ workspace: "Engineering", project: "Core Platform" }],
      sopLinks: [
        {
          title: "SOP Engineering",
          url: "https://drive.google.com/drive/folders/sop-1",
          kind: "DRIVE",
        },
        {
          title: "Standar Git & PR",
          url: "https://docs.google.com/document/d/git-1",
          kind: "DOCS",
        },
      ],
      emailTemplateBody: "Selamat datang di tim Engineering.",
    },
    ...overrides,
  };
}

export function makeRevokeReq(
  provider: ProviderCode,
  externalIdentifier: string | null,
  overrides: Partial<RevokeRequest> = {},
): RevokeRequest {
  const base = makeProvisionReq(provider, overrides);
  return {
    ...base,
    entry: { ...base.entry, externalIdentifier },
    ...overrides,
  };
}
