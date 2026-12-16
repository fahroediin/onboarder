import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type {
  ApiKeyRecord,
  AuthRepo,
  SessionRecord,
  UserRecord,
} from "../../src/server/features/auth/auth.repo";
import {
  createAuthRoutes,
  requireHrisApiKey,
  requireSessionRoles,
  type AuthVariables,
} from "../../src/server/features/auth/auth.handler";
import {
  AuthService,
  hashPassword,
} from "../../src/server/features/auth/auth.service";
import { toErrorResponse } from "../../src/server/shared/errors";
import type { UserRole } from "../../src/server/shared/types";

/**
 * In-memory AuthRepo fake for fast, isolated unit testing of AuthService and auth routes.
 */
export class InMemoryAuthRepo implements AuthRepo {
  private readonly usersById = new Map<string, UserRecord>();
  private readonly sessionsByHash = new Map<string, SessionRecord>();
  private readonly apiKeysById = new Map<string, ApiKeyRecord>();

  seedUser(input: {
    id?: string;
    organizationId: string;
    email: string;
    fullName: string;
    role: UserRole;
    password: string;
    isActive?: boolean;
  }): UserRecord {
    const now = new Date();
    const record: UserRecord = {
      id: input.id ?? randomUUID(),
      organizationId: input.organizationId,
      email: input.email.toLowerCase(),
      fullName: input.fullName,
      role: input.role,
      passwordHash: hashPassword(input.password),
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.usersById.set(record.id, record);
    return record;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.toLowerCase();
    for (const user of this.usersById.values()) {
      if (user.email === normalized) {
        return user;
      }
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    return this.usersById.get(userId) ?? null;
  }

  async createSession(input: {
    organizationId: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<SessionRecord> {
    const record: SessionRecord = {
      id: randomUUID(),
      organizationId: input.organizationId,
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      createdAt: new Date(),
    };
    this.sessionsByHash.set(record.tokenHash, record);
    return record;
  }

  async findSessionWithUserByTokenHash(
    tokenHash: string,
  ): Promise<{ session: SessionRecord; user: UserRecord } | null> {
    const session = this.sessionsByHash.get(tokenHash);
    if (!session) {
      return null;
    }
    const user = this.usersById.get(session.userId);
    if (!user) {
      return null;
    }
    return { session, user };
  }

  async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    this.sessionsByHash.delete(tokenHash);
  }

  async createApiKey(input: {
    organizationId: string;
    label: string;
    keyPrefix: string;
    keyHash: string;
    createdBy: string | null;
  }): Promise<ApiKeyRecord> {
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
    this.apiKeysById.set(record.id, record);
    return record;
  }

  async listApiKeysByOrg(organizationId: string): Promise<ApiKeyRecord[]> {
    return [...this.apiKeysById.values()].filter(
      (item) => item.organizationId === organizationId,
    );
  }

  async findApiKeyByHash(keyHash: string): Promise<ApiKeyRecord | null> {
    for (const key of this.apiKeysById.values()) {
      if (key.keyHash === keyHash) {
        return key;
      }
    }
    return null;
  }

  async touchApiKeyLastUsed(keyId: string, at: Date): Promise<void> {
    const existing = this.apiKeysById.get(keyId);
    if (existing) {
      this.apiKeysById.set(keyId, { ...existing, lastUsedAt: at });
    }
  }

  async revokeApiKey(
    organizationId: string,
    keyId: string,
    revokedAt: Date,
  ): Promise<ApiKeyRecord | null> {
    const existing = this.apiKeysById.get(keyId);
    if (!existing || existing.organizationId !== organizationId) {
      return null;
    }
    const updated: ApiKeyRecord = { ...existing, revokedAt };
    this.apiKeysById.set(keyId, updated);
    return updated;
  }
}

export function buildAuthTestHarness(sessionTtlMs?: number) {
  const orgId = randomUUID();
  const repo = new InMemoryAuthRepo();
  repo.seedUser({
    organizationId: orgId,
    email: "admin@example.com",
    fullName: "Admin",
    role: "ADMIN",
    password: "Onboarder123!",
  });
  repo.seedUser({
    organizationId: orgId,
    email: "hr@example.com",
    fullName: "Tim HR",
    role: "HR",
    password: "Onboarder123!",
  });
  repo.seedUser({
    organizationId: orgId,
    email: "infra@example.com",
    fullName: "Tim Infra",
    role: "INFRA",
    password: "Onboarder123!",
  });
  repo.seedUser({
    organizationId: orgId,
    email: "inactive@example.com",
    fullName: "Inactive User",
    role: "HR",
    password: "Onboarder123!",
    isActive: false,
  });

  const authService = new AuthService(repo, sessionTtlMs);
  const app = new Hono<{ Variables: AuthVariables }>();
  app.onError((err) => {
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });

  app.route("/", createAuthRoutes({ authService, secureCookie: false }));
  app.get(
    "/api/test/infra-only",
    requireSessionRoles(authService, ["INFRA", "ADMIN"]),
    (c) =>
      c.json({
        role: c.get("authUser").role,
        organizationId: c.get("organizationId"),
      }),
  );
  app.post("/api/v1/events/onboard", requireHrisApiKey(authService), (c) =>
    c.json({
      organizationId: c.get("organizationId"),
      actor: c.get("actor"),
    }),
  );

  return { app, orgId, repo, authService };
}

export function extractSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error("Missing Set-Cookie header");
  }
  const pair = setCookieHeader.split(";")[0];
  if (!pair) {
    throw new Error("Malformed Set-Cookie header");
  }
  return pair;
}
