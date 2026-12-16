import { and, eq } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import { apiKeys, sessions, users } from "../../db/schema.ts";

export type UserRecord = typeof users.$inferSelect;
export type SessionRecord = typeof sessions.$inferSelect;
export type ApiKeyRecord = typeof apiKeys.$inferSelect;

export interface AuthRepo {
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(userId: string): Promise<UserRecord | null>;
  createSession(input: {
    organizationId: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<SessionRecord>;
  findSessionWithUserByTokenHash(
    tokenHash: string,
  ): Promise<{ session: SessionRecord; user: UserRecord } | null>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;
  createApiKey(input: {
    organizationId: string;
    label: string;
    keyPrefix: string;
    keyHash: string;
    createdBy: string | null;
  }): Promise<ApiKeyRecord>;
  listApiKeysByOrg(organizationId: string): Promise<ApiKeyRecord[]>;
  findApiKeyByHash(keyHash: string): Promise<ApiKeyRecord | null>;
  touchApiKeyLastUsed(keyId: string, at: Date): Promise<void>;
  revokeApiKey(
    organizationId: string,
    keyId: string,
    revokedAt: Date,
  ): Promise<ApiKeyRecord | null>;
}

/**
 * Creates a Drizzle-backed authentication repository for users, sessions, and HRIS API keys.
 */
export function createDrizzleAuthRepo(db: DbClient): AuthRepo {
  return {
    async findUserByEmail(email: string): Promise<UserRecord | null> {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      return row ?? null;
    },

    async findUserById(userId: string): Promise<UserRecord | null> {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      return row ?? null;
    },

    async createSession(input): Promise<SessionRecord> {
      const [row] = await db.insert(sessions).values(input).returning();
      if (!row) {
        throw new Error("Failed to insert session");
      }
      return row;
    },

    async findSessionWithUserByTokenHash(tokenHash: string): Promise<{
      session: SessionRecord;
      user: UserRecord;
    } | null> {
      const [row] = await db
        .select({ session: sessions, user: users })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(eq(sessions.tokenHash, tokenHash))
        .limit(1);
      return row ?? null;
    },

    async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
      await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    },

    async createApiKey(input): Promise<ApiKeyRecord> {
      const [row] = await db.insert(apiKeys).values(input).returning();
      if (!row) {
        throw new Error("Failed to insert API key");
      }
      return row;
    },

    async listApiKeysByOrg(organizationId: string): Promise<ApiKeyRecord[]> {
      return db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.organizationId, organizationId));
    },

    async findApiKeyByHash(keyHash: string): Promise<ApiKeyRecord | null> {
      const [row] = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.keyHash, keyHash))
        .limit(1);
      return row ?? null;
    },

    async touchApiKeyLastUsed(keyId: string, at: Date): Promise<void> {
      await db
        .update(apiKeys)
        .set({ lastUsedAt: at })
        .where(eq(apiKeys.id, keyId));
    },

    async revokeApiKey(
      organizationId: string,
      keyId: string,
      revokedAt: Date,
    ): Promise<ApiKeyRecord | null> {
      const [row] = await db
        .update(apiKeys)
        .set({ revokedAt })
        .where(
          and(
            eq(apiKeys.organizationId, organizationId),
            eq(apiKeys.id, keyId),
          ),
        )
        .returning();
      return row ?? null;
    },
  };
}
