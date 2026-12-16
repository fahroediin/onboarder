import { and, asc, eq } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import { connectorConfigs } from "../../db/schema.ts";
import type {
  ExecutionMode,
  PmProvider,
  ProviderCode,
} from "../../shared/types.ts";

export type ConnectorConfigRecord = typeof connectorConfigs.$inferSelect;

export interface UpsertConnectorConfigInput {
  organizationId: string;
  provider: ProviderCode;
  executionMode: ExecutionMode;
  pmProvider: PmProvider | null;
  isEnabled: boolean;
  publicConfig: Record<string, unknown>;
  encryptedSecrets: string | null;
  secretPreview: string | null;
  updatedBy: string | null;
}

export interface ConnectorsRepo {
  listByOrg(organizationId: string): Promise<ConnectorConfigRecord[]>;
  findByProvider(
    organizationId: string,
    provider: ProviderCode,
  ): Promise<ConnectorConfigRecord | null>;
  upsert(input: UpsertConnectorConfigInput): Promise<ConnectorConfigRecord>;
}

/**
 * Creates a Drizzle-backed repository for organization connector configurations.
 */
export function createDrizzleConnectorsRepo(db: DbClient): ConnectorsRepo {
  return {
    async listByOrg(organizationId: string): Promise<ConnectorConfigRecord[]> {
      return db
        .select()
        .from(connectorConfigs)
        .where(eq(connectorConfigs.organizationId, organizationId))
        .orderBy(asc(connectorConfigs.provider));
    },

    async findByProvider(
      organizationId: string,
      provider: ProviderCode,
    ): Promise<ConnectorConfigRecord | null> {
      const [row] = await db
        .select()
        .from(connectorConfigs)
        .where(
          and(
            eq(connectorConfigs.organizationId, organizationId),
            eq(connectorConfigs.provider, provider),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async upsert(
      input: UpsertConnectorConfigInput,
    ): Promise<ConnectorConfigRecord> {
      const [row] = await db
        .insert(connectorConfigs)
        .values(input)
        .onConflictDoUpdate({
          target: [connectorConfigs.organizationId, connectorConfigs.provider],
          set: {
            executionMode: input.executionMode,
            pmProvider: input.pmProvider,
            isEnabled: input.isEnabled,
            publicConfig: input.publicConfig,
            encryptedSecrets: input.encryptedSecrets,
            secretPreview: input.secretPreview,
            updatedBy: input.updatedBy,
            updatedAt: new Date(),
          },
        })
        .returning();
      if (!row) {
        throw new Error("Failed to upsert connector config");
      }
      return row;
    },
  };
}
