import { z } from "zod";
import { decryptSecret, encryptSecret } from "../../config/crypto.ts";
import { ValidationError } from "../../shared/errors.ts";
import type {
  ExecutionMode,
  PmProvider,
  ProviderCode,
} from "../../shared/types.ts";
import type {
  ConnectorConfigRecord,
  ConnectorsRepo,
} from "./connectors.repo.ts";
import {
  assertRequiredProviderSecrets,
  parseConnectorInput,
  providerCodeParamSchema,
} from "./connectors.schemas.ts";

const secretMapSchema = z.record(z.string());

export interface MaskedConnectorConfig {
  id: string;
  organizationId: string;
  provider: ProviderCode;
  executionMode: ExecutionMode;
  pmProvider: PmProvider | null;
  isEnabled: boolean;
  publicConfig: Record<string, unknown>;
  hasSecret: boolean;
  secretPreview: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DecryptedConnectorConfig {
  config: MaskedConnectorConfig;
  secrets: Record<string, string>;
}

/**
 * Masks a plaintext secret into `"****1234"` format without revealing short values.
 */
export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) {
    return "****";
  }
  return `****${trimmed.slice(-4)}`;
}

function toMaskedConfig(record: ConnectorConfigRecord): MaskedConnectorConfig {
  return {
    id: record.id,
    organizationId: record.organizationId,
    provider: record.provider,
    executionMode: record.executionMode,
    pmProvider: record.pmProvider,
    isEnabled: record.isEnabled,
    publicConfig: record.publicConfig,
    hasSecret:
      record.encryptedSecrets !== null && record.secretPreview !== null,
    secretPreview: record.secretPreview,
    updatedBy: record.updatedBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function decryptSecretMap(
  encryptedSecrets: string | null,
  encryptionKey: string,
): Record<string, string> {
  if (!encryptedSecrets) {
    return {};
  }
  const plaintext = decryptSecret(encryptedSecrets, encryptionKey);
  const parsedJson: unknown = JSON.parse(plaintext);
  return secretMapSchema.parse(parsedJson);
}

function mergeSecretMaps(
  existingSecrets: Record<string, string>,
  incomingSecrets: Record<string, string | undefined>,
  keepExistingSecrets: boolean,
): Record<string, string> {
  const merged: Record<string, string> = keepExistingSecrets
    ? { ...existingSecrets }
    : {};

  for (const [key, value] of Object.entries(incomingSecrets)) {
    if (typeof value !== "string") {
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      merged[key] = trimmed;
    }
  }
  return merged;
}

const PRIMARY_SECRET_KEYS = [
  "googleRefreshToken",
  "githubToken",
  "smtpPass",
  "pmApiToken",
  "apiToken",
  "apiKey",
  "clientSecret",
] as const;

function computeSecretPreview(secrets: Record<string, string>): string | null {
  for (const key of PRIMARY_SECRET_KEYS) {
    const candidate = secrets[key];
    if (candidate) {
      return maskSecret(candidate);
    }
  }
  const values = Object.values(secrets);
  const firstValue = values[0];
  return firstValue ? maskSecret(firstValue) : null;
}

/**
 * Manages organization connector configurations with AES-256-GCM secret encryption and read masking.
 */
export class ConnectorsService {
  private readonly repo: ConnectorsRepo;
  private readonly encryptionKey: string;

  constructor(repo: ConnectorsRepo, encryptionKey: string) {
    this.repo = repo;
    this.encryptionKey = encryptionKey;
  }

  async listMaskedConfigs(orgId: string): Promise<MaskedConnectorConfig[]> {
    const records = await this.repo.listByOrg(orgId);
    return records.map(toMaskedConfig);
  }

  async getMaskedConfig(
    orgId: string,
    provider: ProviderCode,
  ): Promise<MaskedConnectorConfig | null> {
    const record = await this.repo.findByProvider(orgId, provider);
    return record ? toMaskedConfig(record) : null;
  }

  async upsertConnectorConfig(
    orgId: string,
    provider: ProviderCode,
    input: unknown,
    updatedBy: string | null = null,
  ): Promise<MaskedConnectorConfig> {
    const parsedProvider = providerCodeParamSchema.safeParse(provider);
    if (!parsedProvider.success) {
      throw new ValidationError(
        "Invalid connector provider",
        parsedProvider.error.flatten(),
      );
    }

    const parsedInput = parseConnectorInput(parsedProvider.data, input);
    const existing = await this.repo.findByProvider(orgId, parsedProvider.data);
    const samePmProvider =
      parsedProvider.data !== "PM_TOOL" ||
      existing?.pmProvider === parsedInput.pmProvider;
    const shouldKeepExisting =
      Boolean(existing) && parsedInput.keepExistingSecrets && samePmProvider;
    const existingSecrets =
      existing && shouldKeepExisting
        ? decryptSecretMap(existing.encryptedSecrets, this.encryptionKey)
        : {};

    const mergedSecrets = mergeSecretMaps(
      existingSecrets,
      parsedInput.incomingSecrets,
      shouldKeepExisting,
    );

    assertRequiredProviderSecrets(
      parsedProvider.data,
      parsedInput.pmProvider,
      parsedInput.executionMode,
      mergedSecrets,
    );

    const hasAnySecret = Object.keys(mergedSecrets).length > 0;
    const encryptedSecrets = hasAnySecret
      ? encryptSecret(JSON.stringify(mergedSecrets), this.encryptionKey)
      : null;
    const secretPreview = computeSecretPreview(mergedSecrets);

    const saved = await this.repo.upsert({
      organizationId: orgId,
      provider: parsedProvider.data,
      executionMode: parsedInput.executionMode,
      pmProvider: parsedInput.pmProvider,
      isEnabled: parsedInput.isEnabled,
      publicConfig: parsedInput.publicConfig,
      encryptedSecrets,
      secretPreview,
      updatedBy,
    });

    return toMaskedConfig(saved);
  }

  async getDecryptedConnectorConfig(
    orgId: string,
    provider: ProviderCode,
  ): Promise<DecryptedConnectorConfig | null> {
    const parsedProvider = providerCodeParamSchema.safeParse(provider);
    if (!parsedProvider.success) {
      throw new ValidationError(
        "Invalid connector provider",
        parsedProvider.error.flatten(),
      );
    }
    const record = await this.repo.findByProvider(orgId, parsedProvider.data);
    if (!record) {
      return null;
    }
    return {
      config: toMaskedConfig(record),
      secrets: decryptSecretMap(record.encryptedSecrets, this.encryptionKey),
    };
  }
}
