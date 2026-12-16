import { randomUUID } from "node:crypto";
import type {
  ApiKeyRecord,
  AuthRepo,
  SessionRecord,
  UserRecord,
} from "../../src/server/features/auth/auth.repo.ts";
import type {
  ConnectorConfigRecord,
  ConnectorsRepo,
  UpsertConnectorConfigInput,
} from "../../src/server/features/connectors/connectors.repo.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  AuditLogRecord,
  IdempotencyKeyRecord,
} from "../../src/server/features/onboarding/onboarding.repo.types.ts";
import type {
  RoleTemplateRecord,
  TemplatesRepo,
  UpsertRoleTemplateInput,
} from "../../src/server/features/templates/templates.repo.ts";
import type { ProviderCode } from "../../src/server/shared/types.ts";

export interface E2eStore {
  organizationId: string;
  usersById: Map<string, UserRecord>;
  sessionsByHash: Map<string, SessionRecord>;
  apiKeysById: Map<string, ApiKeyRecord>;
  templatesById: Map<string, RoleTemplateRecord>;
  connectorsByKey: Map<string, ConnectorConfigRecord>;
  subjectsById: Map<string, AccessSubjectRecord>;
  entriesById: Map<string, AccessLedgerEntryRecord>;
  idempotencyByKey: Map<string, IdempotencyKeyRecord>;
  audits: AuditLogRecord[];
  locks: Map<string, Promise<void>>;
}

export function createE2eStore(organizationId = randomUUID()): E2eStore {
  return {
    organizationId,
    usersById: new Map(),
    sessionsByHash: new Map(),
    apiKeysById: new Map(),
    templatesById: new Map(),
    connectorsByKey: new Map(),
    subjectsById: new Map(),
    entriesById: new Map(),
    idempotencyByKey: new Map(),
    audits: [],
    locks: new Map(),
  };
}

export function clearE2eStore(store: E2eStore): void {
  store.usersById.clear();
  store.sessionsByHash.clear();
  store.apiKeysById.clear();
  store.templatesById.clear();
  store.connectorsByKey.clear();
  store.subjectsById.clear();
  store.entriesById.clear();
  store.idempotencyByKey.clear();
  store.audits.length = 0;
  store.locks.clear();
}

export async function withStoreLock<T>(
  store: E2eStore,
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = store.locks.get(key) ?? Promise.resolve();
  let release: () => void = () => undefined;
  store.locks.set(
    key,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function createMemoryAuthRepo(store: E2eStore): AuthRepo {
  return {
    async findUserByEmail(email: string): Promise<UserRecord | null> {
      const target = email.toLowerCase();
      for (const user of store.usersById.values()) {
        if (user.email === target) return user;
      }
      return null;
    },

    async findUserById(userId: string): Promise<UserRecord | null> {
      return store.usersById.get(userId) ?? null;
    },

    async createSession(input): Promise<SessionRecord> {
      const record: SessionRecord = {
        id: randomUUID(),
        organizationId: input.organizationId,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: new Date(),
      };
      store.sessionsByHash.set(record.tokenHash, record);
      return record;
    },

    async findSessionWithUserByTokenHash(tokenHash: string) {
      const session = store.sessionsByHash.get(tokenHash);
      if (!session) return null;
      const user = store.usersById.get(session.userId);
      return user ? { session, user } : null;
    },

    async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
      store.sessionsByHash.delete(tokenHash);
    },

    async createApiKey(input): Promise<ApiKeyRecord> {
      const record: ApiKeyRecord = {
        id: randomUUID(),
        organizationId: input.organizationId,
        label: input.label,
        keyPrefix: input.keyPrefix,
        keyHash: input.keyHash,
        createdBy: input.createdBy,
        revokedAt: null,
        lastUsedAt: null,
        createdAt: new Date(),
      };
      store.apiKeysById.set(record.id, record);
      return record;
    },

    async listApiKeysByOrg(organizationId: string): Promise<ApiKeyRecord[]> {
      return [...store.apiKeysById.values()].filter(
        (k) => k.organizationId === organizationId,
      );
    },

    async findApiKeyByHash(keyHash: string): Promise<ApiKeyRecord | null> {
      for (const key of store.apiKeysById.values()) {
        if (key.keyHash === keyHash) return key;
      }
      return null;
    },

    async touchApiKeyLastUsed(keyId: string, at: Date): Promise<void> {
      const existing = store.apiKeysById.get(keyId);
      if (existing) {
        store.apiKeysById.set(keyId, { ...existing, lastUsedAt: at });
      }
    },

    async revokeApiKey(organizationId: string, keyId: string, revokedAt: Date) {
      const existing = store.apiKeysById.get(keyId);
      if (!existing || existing.organizationId !== organizationId) return null;
      const updated = { ...existing, revokedAt };
      store.apiKeysById.set(keyId, updated);
      return updated;
    },
  };
}

export function createMemoryTemplatesRepo(store: E2eStore): TemplatesRepo {
  return {
    async listByOrg(organizationId: string): Promise<RoleTemplateRecord[]> {
      return [...store.templatesById.values()]
        .filter((t) => t.organizationId === organizationId)
        .sort(
          (a, b) =>
            a.division.localeCompare(b.division) ||
            a.roleCode.localeCompare(b.roleCode),
        );
    },

    async findByDivisionRole(
      organizationId: string,
      division: string,
      roleCode: string,
    ): Promise<RoleTemplateRecord | null> {
      for (const item of store.templatesById.values()) {
        if (
          item.organizationId === organizationId &&
          item.division === division &&
          item.roleCode === roleCode
        ) {
          return item;
        }
      }
      return null;
    },

    async findById(
      organizationId: string,
      id: string,
    ): Promise<RoleTemplateRecord | null> {
      const item = store.templatesById.get(id);
      return item && item.organizationId === organizationId ? item : null;
    },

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
      store.templatesById.set(record.id, record);
      return record;
    },

    async deleteById(organizationId: string, id: string): Promise<boolean> {
      const existing = await this.findById(organizationId, id);
      return existing ? store.templatesById.delete(id) : false;
    },
  };
}

export function createMemoryConnectorsRepo(store: E2eStore): ConnectorsRepo {
  const keyFor = (orgId: string, provider: ProviderCode) =>
    `${orgId}:${provider}`;

  return {
    async listByOrg(organizationId: string): Promise<ConnectorConfigRecord[]> {
      return [...store.connectorsByKey.values()]
        .filter((c) => c.organizationId === organizationId)
        .sort((a, b) => a.provider.localeCompare(b.provider));
    },

    async findByProvider(
      organizationId: string,
      provider: ProviderCode,
    ): Promise<ConnectorConfigRecord | null> {
      return (
        store.connectorsByKey.get(keyFor(organizationId, provider)) ?? null
      );
    },

    async upsert(
      input: UpsertConnectorConfigInput,
    ): Promise<ConnectorConfigRecord> {
      const key = keyFor(input.organizationId, input.provider);
      const existing = store.connectorsByKey.get(key);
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
      store.connectorsByKey.set(key, record);
      return record;
    },
  };
}
