import { z } from "zod";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  AuditLogDto,
  BatchMatchPreview,
  InfraTaskItem,
  MaskedConnectorConfig,
  OffboardingMonitoringItem,
  PublicApiKey,
  PublicUser,
  RoleTemplateRecord,
  SubjectDetailResponse,
} from "./types.ts";

export const userRoleSchema = z.enum(["HR", "INFRA", "ADMIN"]);
export const subjectStatusSchema = z.enum([
  "ONBOARDING_STAGE_1",
  "ONBOARDING_STAGE_2",
  "ACTIVE",
  "OFFBOARDING_SCHEDULED",
  "OFFBOARDING_IN_PROGRESS",
  "OFFBOARDED",
]);
export const ledgerStatusSchema = z.enum([
  "PENDING_PREREQUISITE",
  "PENDING_EXECUTION",
  "PROVISIONED",
  "FAILED",
  "REVOCATION_SCHEDULED",
  "REVOCATION_PENDING",
  "REVOKED",
  "REVOCATION_FAILED",
]);
export const providerCodeSchema = z.enum([
  "MAIL_ROUNDCUBE",
  "OUTSYSTEMS",
  "FORTIGATE_VPN",
  "GITHUB_ORG",
  "GOOGLE_DRIVE",
  "PM_TOOL",
  "SOP_EMAIL",
]);
export const executionModeSchema = z.enum(["AUTO_API", "MANUAL_TASK"]);
export const pmProviderSchema = z.enum(["HULY", "JIRA", "TRELLO"]);

export const publicUserSchema: z.ZodType<PublicUser> = z.object({
  id: z.string(),
  organizationId: z.string(),
  email: z.string(),
  fullName: z.string(),
  role: userRoleSchema,
  isActive: z.boolean(),
});

export const accessSubjectSchema: z.ZodType<AccessSubjectRecord> = z.object({
  id: z.string(),
  organizationId: z.string(),
  externalSubjectKey: z.string().nullable(),
  fullName: z.string(),
  personalEmail: z.string().nullable(),
  companyEmail: z.string().nullable(),
  googleAccountEmail: z.string().nullable(),
  githubUsername: z.string().nullable(),
  division: z.string(),
  roleCode: z.string(),
  status: subjectStatusSchema,
  offboardEffectiveAt: z.string().nullable(),
  offboardJobId: z.string().nullable(),
  slaReminderSentAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const accessLedgerEntrySchema: z.ZodType<AccessLedgerEntryRecord> =
  z.object({
    id: z.string(),
    subjectId: z.string(),
    organizationId: z.string(),
    provider: providerCodeSchema,
    executionMode: executionModeSchema,
    stage: z.number(),
    targetResource: z.string(),
    externalIdentifier: z.string().nullable(),
    status: ledgerStatusSchema,
    evidenceNote: z.string().nullable(),
    lastError: z.string().nullable(),
    provisionedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  });

export const auditLogSchema: z.ZodType<AuditLogDto> = z.object({
  id: z.string(),
  organizationId: z.string(),
  actorType: z.string(),
  actorId: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  metadata: z.record(z.unknown()),
  createdAt: z.string(),
});

export const cancelOffboardResSchema = z.object({
  subject: accessSubjectSchema,
  ledgerEntries: z.array(accessLedgerEntrySchema),
});

export const subjectDetailSchema: z.ZodType<SubjectDetailResponse> = z.object({
  subject: accessSubjectSchema,
  ledgerEntries: z.array(accessLedgerEntrySchema),
  auditLogs: z.array(auditLogSchema),
});

export const roleTemplateSchema: z.ZodType<RoleTemplateRecord> = z.object({
  id: z.string(),
  organizationId: z.string(),
  division: z.string(),
  roleCode: z.string(),
  displayName: z.string(),
  requiredAccounts: z.array(providerCodeSchema),
  githubTeams: z.array(z.string()),
  driveFolders: z.array(
    z.object({
      folderId: z.string(),
      label: z.string(),
      category: z.enum(["WORK", "SOP"]),
      permissionRole: z.enum(["reader", "writer"]),
    }),
  ),
  pmTargets: z.array(
    z.object({
      workspace: z.string(),
      project: z.string(),
      board: z.string().optional(),
    }),
  ),
  sopLinks: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      kind: z.enum(["DRIVE", "PPT", "DOCS", "OTHER"]),
    }),
  ),
  emailTemplateBody: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const infraTaskItemSchema: z.ZodType<InfraTaskItem> = z.object({
  entry: accessLedgerEntrySchema,
  subject: accessSubjectSchema,
  taskKind: z.enum(["PROVISION", "REVOCATION"]),
});

const batchCandidateSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  companyEmail: z.string().nullable(),
  externalSubjectKey: z.string().nullable(),
  division: z.string(),
  roleCode: z.string(),
  status: subjectStatusSchema,
});

export const batchMatchPreviewSchema: z.ZodType<BatchMatchPreview> = z.object({
  items: z.array(
    z.object({
      index: z.number(),
      query: z.string(),
      effectiveAt: z.string().nullable(),
      matchStatus: z.enum([
        "MATCHED",
        "AMBIGUOUS",
        "NOT_FOUND",
        "ALREADY_OFFBOARDING",
      ]),
      matchedSubject: batchCandidateSchema.nullable(),
      candidates: z.array(batchCandidateSchema),
    }),
  ),
  canProceed: z.boolean(),
  summary: z.object({
    total: z.number(),
    matched: z.number(),
    ambiguous: z.number(),
    notFound: z.number(),
    alreadyOffboarding: z.number(),
    duplicates: z.number(),
  }),
});

export const monitoringItemSchema: z.ZodType<OffboardingMonitoringItem> =
  z.object({
    subject: accessSubjectSchema,
    ledgerEntries: z.array(accessLedgerEntrySchema),
    slaDueAt: z.string().nullable(),
    isSlaOverdue: z.boolean(),
    counts: z.object({
      total: z.number(),
      revoked: z.number(),
      pending: z.number(),
      failed: z.number(),
      scheduled: z.number(),
    }),
  });

export const maskedConnectorSchema: z.ZodType<MaskedConnectorConfig> = z.object(
  {
    id: z.string(),
    organizationId: z.string(),
    provider: providerCodeSchema,
    executionMode: executionModeSchema,
    pmProvider: pmProviderSchema.nullable(),
    isEnabled: z.boolean(),
    publicConfig: z.record(z.unknown()),
    hasSecret: z.boolean(),
    secretPreview: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  },
);

export const publicApiKeySchema: z.ZodType<PublicApiKey> = z.object({
  id: z.string(),
  organizationId: z.string(),
  label: z.string(),
  keyPrefix: z.string(),
  createdBy: z.string().nullable(),
  revokedAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
});
