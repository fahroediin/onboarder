import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { AuthVariables } from "../../src/server/features/auth/auth.handler";
import { createConnectorsRoutes } from "../../src/server/features/connectors/connectors.handler";
import type {
  ConnectorConfigRecord,
  ConnectorsRepo,
  UpsertConnectorConfigInput,
} from "../../src/server/features/connectors/connectors.repo";
import { ConnectorsService } from "../../src/server/features/connectors/connectors.service";
import { createTemplatesRoutes } from "../../src/server/features/templates/templates.handler";
import type {
  RoleTemplateRecord,
  TemplatesRepo,
  UpsertRoleTemplateInput,
} from "../../src/server/features/templates/templates.repo";
import { TemplatesService } from "../../src/server/features/templates/templates.service";
import { toErrorResponse } from "../../src/server/shared/errors";
import type { ProviderCode } from "../../src/server/shared/types";
import { buildAuthTestHarness, extractSessionCookie } from "./auth-fake";

export const TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

export const SAMPLE_TECH_BE_BUNDLE = {
  division: "TECH",
  roleCode: "DEV-BE",
  displayName: "Backend Developer",
  requiredAccounts: [
    "MAIL_ROUNDCUBE",
    "OUTSYSTEMS",
    "FORTIGATE_VPN",
    "GITHUB_ORG",
    "GOOGLE_DRIVE",
    "PM_TOOL",
    "SOP_EMAIL",
  ],
  githubTeams: ["engineering", "backend-core"],
  driveFolders: [
    {
      folderId: "work-folder-1",
      label: "Folder Kerja",
      category: "WORK",
      permissionRole: "writer",
    },
    {
      folderId: "sop-folder-1",
      label: "SOP Tech",
      category: "SOP",
      permissionRole: "reader",
    },
  ],
  pmTargets: [{ workspace: "Engineering", project: "Core Platform" }],
  sopLinks: [
    {
      title: "SOP Backend",
      url: "https://drive.google.com/drive/folders/sop-folder-1",
      kind: "DRIVE",
    },
    {
      title: "Deck Orientasi",
      url: "https://docs.google.com/presentation/d/abc123",
      kind: "PPT",
    },
    {
      title: "Panduan API",
      url: "https://docs.google.com/document/d/xyz789",
      kind: "DOCS",
    },
  ],
  emailTemplateBody: "Selamat bergabung sebagai Backend Developer.",
};

/**
 * In-memory TemplatesRepo fake for isolated unit tests.
 */
export class InMemoryTemplatesRepo implements TemplatesRepo {
  private readonly recordsById = new Map<string, RoleTemplateRecord>();

  async listByOrg(organizationId: string): Promise<RoleTemplateRecord[]> {
    return [...this.recordsById.values()]
      .filter((item) => item.organizationId === organizationId)
      .sort((a, b) => {
        const divCmp = a.division.localeCompare(b.division);
        return divCmp !== 0 ? divCmp : a.roleCode.localeCompare(b.roleCode);
      });
  }

  async findByDivisionRole(
    organizationId: string,
    division: string,
    roleCode: string,
  ): Promise<RoleTemplateRecord | null> {
    for (const item of this.recordsById.values()) {
      if (
        item.organizationId === organizationId &&
        item.division === division &&
        item.roleCode === roleCode
      ) {
        return item;
      }
    }
    return null;
  }

  async findById(
    organizationId: string,
    id: string,
  ): Promise<RoleTemplateRecord | null> {
    const existing = this.recordsById.get(id);
    if (!existing || existing.organizationId !== organizationId) {
      return null;
    }
    return existing;
  }

  async upsert(input: UpsertRoleTemplateInput): Promise<RoleTemplateRecord> {
    const existing = await this.findByDivisionRole(
      input.organizationId,
      input.division,
      input.roleCode,
    );
    const now = new Date();
    const record: RoleTemplateRecord = {
      id: existing?.id ?? randomUUID(),
      organizationId: input.organizationId,
      division: input.division,
      roleCode: input.roleCode,
      displayName: input.displayName,
      requiredAccounts: input.requiredAccounts,
      githubTeams: input.githubTeams,
      driveFolders: input.driveFolders,
      pmTargets: input.pmTargets,
      sopLinks: input.sopLinks,
      emailTemplateBody: input.emailTemplateBody,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.recordsById.set(record.id, record);
    return record;
  }

  async deleteById(organizationId: string, id: string): Promise<boolean> {
    const existing = await this.findById(organizationId, id);
    if (!existing) {
      return false;
    }
    return this.recordsById.delete(id);
  }
}

/**
 * In-memory ConnectorsRepo fake for isolated unit tests.
 */
export class InMemoryConnectorsRepo implements ConnectorsRepo {
  private readonly recordsByKey = new Map<string, ConnectorConfigRecord>();

  private key(organizationId: string, provider: ProviderCode): string {
    return `${organizationId}:${provider}`;
  }

  async listByOrg(organizationId: string): Promise<ConnectorConfigRecord[]> {
    return [...this.recordsByKey.values()]
      .filter((item) => item.organizationId === organizationId)
      .sort((a, b) => a.provider.localeCompare(b.provider));
  }

  async findByProvider(
    organizationId: string,
    provider: ProviderCode,
  ): Promise<ConnectorConfigRecord | null> {
    return this.recordsByKey.get(this.key(organizationId, provider)) ?? null;
  }

  async upsert(
    input: UpsertConnectorConfigInput,
  ): Promise<ConnectorConfigRecord> {
    const k = this.key(input.organizationId, input.provider);
    const existing = this.recordsByKey.get(k);
    const now = new Date();
    const record: ConnectorConfigRecord = {
      id: existing?.id ?? randomUUID(),
      organizationId: input.organizationId,
      provider: input.provider,
      executionMode: input.executionMode,
      pmProvider: input.pmProvider,
      isEnabled: input.isEnabled,
      publicConfig: input.publicConfig,
      encryptedSecrets: input.encryptedSecrets,
      secretPreview: input.secretPreview,
      updatedBy: input.updatedBy,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.recordsByKey.set(k, record);
    return record;
  }
}

export function buildTemplatesConnectorsHarness(options?: {
  fetchFn?: typeof fetch;
  googleOAuth?: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  };
}) {
  const auth = buildAuthTestHarness();
  const templatesRepo = new InMemoryTemplatesRepo();
  const connectorsRepo = new InMemoryConnectorsRepo();
  const templatesService = new TemplatesService(templatesRepo);
  const connectorsService = new ConnectorsService(
    connectorsRepo,
    TEST_ENCRYPTION_KEY,
  );

  const app = new Hono<{ Variables: AuthVariables }>();
  app.onError((err) => {
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });

  app.route("/", auth.app);
  app.route(
    "/",
    createTemplatesRoutes({
      authService: auth.authService,
      templatesService,
    }),
  );
  app.route(
    "/",
    createConnectorsRoutes({
      authService: auth.authService,
      connectorsService,
      googleOAuth: options?.googleOAuth ?? {
        clientId: "google-client-id-123",
        clientSecret: "google-client-secret-456",
        redirectUri:
          "http://localhost:3000/api/admin/connectors/google-drive/oauth/callback",
      },
      fetchFn: options?.fetchFn,
    }),
  );

  return {
    app,
    orgId: auth.orgId,
    templatesRepo,
    connectorsRepo,
    templatesService,
    connectorsService,
  };
}

export async function loginAsTestUser(
  app: Hono<{ Variables: AuthVariables }>,
  email: string,
): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Onboarder123!" }),
  });
  if (res.status !== 200) {
    throw new Error(`Expected login 200 for ${email}, got ${res.status}`);
  }
  return extractSessionCookie(res.headers.get("set-cookie"));
}

export function createJsonClient(
  app: Hono<{ Variables: AuthVariables }>,
  cookie: string,
) {
  return (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        cookie,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
}
