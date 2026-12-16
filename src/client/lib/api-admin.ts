import { z } from "zod";
import { requestJson } from "./api-core.ts";
import {
  accessLedgerEntrySchema,
  accessSubjectSchema,
  batchMatchPreviewSchema,
  cancelOffboardResSchema,
  infraTaskItemSchema,
  maskedConnectorSchema,
  monitoringItemSchema,
  publicApiKeySchema,
  roleTemplateSchema,
} from "./api-schemas.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  BatchMatchPreview,
  InfraTaskItem,
  InfraTaskKind,
  MaskedConnectorConfig,
  OffboardingMonitoringItem,
  ProviderCode,
  PublicApiKey,
  RoleTemplateRecord,
  UpsertTemplatePayload,
} from "./types.ts";

const okStatusSchema = z.object({ status: z.string() });
const listTemplatesSchema = z.object({ items: z.array(roleTemplateSchema) });
const upsertTemplateResSchema = z.object({ template: roleTemplateSchema });
const listInfraTasksSchema = z.object({ items: z.array(infraTaskItemSchema) });
const taskResultSchema = z.object({
  entry: accessLedgerEntrySchema,
  subject: accessSubjectSchema,
});
const subjectLedgerSchema = z.object({
  subject: accessSubjectSchema,
  ledgerEntries: z.array(accessLedgerEntrySchema),
});
const batchOffboardResSchema = z.object({
  items: z.array(subjectLedgerSchema),
});
const monitoringResSchema = z.object({ items: z.array(monitoringItemSchema) });
const listConnectorsResSchema = z.object({
  items: z.array(maskedConnectorSchema),
});
const upsertConnectorResSchema = z.object({
  connector: maskedConnectorSchema,
});
const googleOAuthStartSchema = z.object({
  url: z.string(),
  state: z.string(),
});
const listApiKeysSchema = z.object({ items: z.array(publicApiKeySchema) });
const createApiKeyResSchema = z.object({
  apiKey: publicApiKeySchema,
  rawKey: z.string(),
});
const revokeApiKeyResSchema = z.object({ apiKey: publicApiKeySchema });

export const adminAndOperationsApi = {
  listTemplates(): Promise<RoleTemplateRecord[]> {
    return requestJson("/api/templates", listTemplatesSchema).then(
      (r) => r.items,
    );
  },

  upsertTemplate(payload: UpsertTemplatePayload): Promise<RoleTemplateRecord> {
    return requestJson("/api/templates", upsertTemplateResSchema, {
      method: "PUT",
      body: JSON.stringify(payload),
    }).then((r) => r.template);
  },

  deleteTemplate(id: string): Promise<void> {
    return requestJson(`/api/templates/${id}`, okStatusSchema, {
      method: "DELETE",
    }).then(() => undefined);
  },

  listInfraTasks(kind?: InfraTaskKind): Promise<InfraTaskItem[]> {
    const url = kind ? `/api/infra-tasks?kind=${kind}` : "/api/infra-tasks";
    return requestJson(url, listInfraTasksSchema).then((r) => r.items);
  },

  completeProvisionTask(
    entryId: string,
    payload: {
      companyEmail?: string;
      externalIdentifier?: string;
      evidenceNote?: string;
    },
  ): Promise<{
    entry: AccessLedgerEntryRecord;
    subject: AccessSubjectRecord;
  }> {
    return requestJson(
      `/api/infra-tasks/${entryId}/complete-provision`,
      taskResultSchema,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  completeRevocationTask(
    entryId: string,
    payload: { evidenceNote?: string },
  ): Promise<{
    entry: AccessLedgerEntryRecord;
    subject: AccessSubjectRecord;
  }> {
    return requestJson(
      `/api/infra-tasks/${entryId}/complete-revocation`,
      taskResultSchema,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  previewBatchOffboard(
    lines: Array<{ query: string; effectiveAt?: string }>,
  ): Promise<BatchMatchPreview> {
    return requestJson(
      "/api/offboarding/preview-batch",
      batchMatchPreviewSchema,
      { method: "POST", body: JSON.stringify({ lines }) },
    );
  },

  triggerBatchOffboard(
    items: Array<{ subjectId?: string; query?: string; effectiveAt?: string }>,
  ): Promise<{
    items: Array<{
      subject: AccessSubjectRecord;
      ledgerEntries: AccessLedgerEntryRecord[];
    }>;
  }> {
    return requestJson("/api/offboarding/batch", batchOffboardResSchema, {
      method: "POST",
      body: JSON.stringify({ items }),
    });
  },

  triggerSingleOffboard(
    subjectId: string,
    effectiveAt?: string | null,
  ): Promise<{
    subject: AccessSubjectRecord;
    ledgerEntries: AccessLedgerEntryRecord[];
  }> {
    return requestJson(`/api/offboarding/${subjectId}`, subjectLedgerSchema, {
      method: "POST",
      body: JSON.stringify({ effectiveAt: effectiveAt || null }),
    });
  },

  cancelScheduledOffboard(subjectId: string): Promise<{
    subject: AccessSubjectRecord;
    ledgerEntries: AccessLedgerEntryRecord[];
  }> {
    return requestJson(
      `/api/offboarding/${subjectId}/cancel`,
      cancelOffboardResSchema,
      { method: "POST" },
    );
  },

  listOffboardingMonitoring(): Promise<OffboardingMonitoringItem[]> {
    return requestJson("/api/offboarding/monitoring", monitoringResSchema).then(
      (r) => r.items,
    );
  },

  listConnectors(): Promise<MaskedConnectorConfig[]> {
    return requestJson("/api/admin/connectors", listConnectorsResSchema).then(
      (r) => r.items,
    );
  },

  upsertConnector(
    provider: ProviderCode,
    payload: Record<string, unknown>,
  ): Promise<MaskedConnectorConfig> {
    return requestJson(
      `/api/admin/connectors/${provider}`,
      upsertConnectorResSchema,
      { method: "PUT", body: JSON.stringify(payload) },
    ).then((r) => r.connector);
  },

  startGoogleDriveOAuth(): Promise<{ url: string; state: string }> {
    return requestJson(
      "/api/admin/connectors/google-drive/oauth/start",
      googleOAuthStartSchema,
    );
  },

  listApiKeys(): Promise<PublicApiKey[]> {
    return requestJson("/api/admin/api-keys", listApiKeysSchema).then(
      (r) => r.items,
    );
  },

  createApiKey(label: string): Promise<{
    apiKey: PublicApiKey;
    rawKey: string;
  }> {
    return requestJson("/api/admin/api-keys", createApiKeyResSchema, {
      method: "POST",
      body: JSON.stringify({ label }),
    });
  },

  revokeApiKey(id: string): Promise<PublicApiKey> {
    return requestJson(`/api/admin/api-keys/${id}`, revokeApiKeyResSchema, {
      method: "DELETE",
    }).then((r) => r.apiKey);
  },
};
