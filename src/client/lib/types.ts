export type UserRole = "HR" | "INFRA" | "ADMIN";

export type SubjectStatus =
  | "ONBOARDING_STAGE_1"
  | "ONBOARDING_STAGE_2"
  | "ACTIVE"
  | "OFFBOARDING_SCHEDULED"
  | "OFFBOARDING_IN_PROGRESS"
  | "OFFBOARDED";

export type LedgerStatus =
  | "PENDING_PREREQUISITE"
  | "PENDING_EXECUTION"
  | "PROVISIONED"
  | "FAILED"
  | "REVOCATION_SCHEDULED"
  | "REVOCATION_PENDING"
  | "REVOKED"
  | "REVOCATION_FAILED";

export type ProviderCode =
  | "MAIL_ROUNDCUBE"
  | "OUTSYSTEMS"
  | "FORTIGATE_VPN"
  | "GITHUB_ORG"
  | "GOOGLE_DRIVE"
  | "PM_TOOL"
  | "SOP_EMAIL";

export type ExecutionMode = "AUTO_API" | "MANUAL_TASK";
export type PmProvider = "HULY" | "JIRA" | "TRELLO";
export type InfraTaskKind = "PROVISION" | "REVOCATION";

export type NavTabId =
  | "monitoring"
  | "onboarding"
  | "offboarding"
  | "infra"
  | "templates"
  | "connectors";

export interface PublicUser {
  id: string;
  organizationId: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
}

export interface DriveFolderConfig {
  folderId: string;
  label: string;
  category: "WORK" | "SOP";
  permissionRole: "reader" | "writer";
}

export interface PmTargetConfig {
  workspace: string;
  project: string;
  board?: string;
}

export interface SopLinkConfig {
  title: string;
  url: string;
  kind: "DRIVE" | "PPT" | "DOCS" | "OTHER";
}

export interface RoleTemplateRecord {
  id: string;
  organizationId: string;
  division: string;
  roleCode: string;
  displayName: string;
  requiredAccounts: ProviderCode[];
  githubTeams: string[];
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  emailTemplateBody: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertTemplatePayload {
  division: string;
  roleCode: string;
  displayName: string;
  requiredAccounts: ProviderCode[];
  githubTeams: string[];
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  emailTemplateBody: string;
}

export interface AccessSubjectRecord {
  id: string;
  organizationId: string;
  externalSubjectKey: string | null;
  fullName: string;
  personalEmail: string | null;
  companyEmail: string | null;
  googleAccountEmail: string | null;
  githubUsername: string | null;
  division: string;
  roleCode: string;
  status: SubjectStatus;
  offboardEffectiveAt: string | null;
  offboardJobId: string | null;
  slaReminderSentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccessLedgerEntryRecord {
  id: string;
  subjectId: string;
  organizationId: string;
  provider: ProviderCode;
  executionMode: ExecutionMode;
  stage: number;
  targetResource: string;
  externalIdentifier: string | null;
  status: LedgerStatus;
  evidenceNote: string | null;
  lastError: string | null;
  provisionedAt: string | null;
  revokedAt: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogDto {
  id: string;
  organizationId: string;
  actorType: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SubjectDetailResponse {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  auditLogs: AuditLogDto[];
}

export interface TriggerOnboardingPayload {
  externalSubjectKey?: string;
  fullName: string;
  personalEmail?: string;
  companyEmail?: string;
  googleAccountEmail?: string;
  githubUsername?: string;
  division: string;
  roleCode: string;
}

export interface InfraTaskItem {
  entry: AccessLedgerEntryRecord;
  subject: AccessSubjectRecord;
  taskKind: InfraTaskKind;
}

export type BatchMatchStatus =
  | "MATCHED"
  | "AMBIGUOUS"
  | "NOT_FOUND"
  | "ALREADY_OFFBOARDING";

export interface BatchMatchCandidate {
  id: string;
  fullName: string;
  companyEmail: string | null;
  externalSubjectKey: string | null;
  division: string;
  roleCode: string;
  status: SubjectStatus;
}

export interface BatchMatchItem {
  index: number;
  query: string;
  effectiveAt: string | null;
  matchStatus: BatchMatchStatus;
  matchedSubject: BatchMatchCandidate | null;
  candidates: BatchMatchCandidate[];
}

export interface BatchMatchPreview {
  items: BatchMatchItem[];
  canProceed: boolean;
  summary: {
    total: number;
    matched: number;
    ambiguous: number;
    notFound: number;
    alreadyOffboarding: number;
    duplicates: number;
  };
}

export interface OffboardingMonitoringItem {
  subject: AccessSubjectRecord;
  ledgerEntries: AccessLedgerEntryRecord[];
  slaDueAt: string | null;
  isSlaOverdue: boolean;
  counts: {
    total: number;
    revoked: number;
    pending: number;
    failed: number;
    scheduled: number;
  };
}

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
  createdAt: string;
  updatedAt: string;
}

export interface PublicApiKey {
  id: string;
  organizationId: string;
  label: string;
  keyPrefix: string;
  createdBy: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}
