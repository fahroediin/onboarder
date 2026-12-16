export const SUBJECT_STATUSES = [
  "ONBOARDING_STAGE_1",
  "ONBOARDING_STAGE_2",
  "ACTIVE",
  "OFFBOARDING_SCHEDULED",
  "OFFBOARDING_IN_PROGRESS",
  "OFFBOARDED",
] as const;

export type SubjectStatus = (typeof SUBJECT_STATUSES)[number];

export const LEDGER_STATUSES = [
  "PENDING_PREREQUISITE",
  "PENDING_EXECUTION",
  "PROVISIONED",
  "FAILED",
  "REVOCATION_SCHEDULED",
  "REVOCATION_PENDING",
  "REVOKED",
  "REVOCATION_FAILED",
] as const;

export type LedgerStatus = (typeof LEDGER_STATUSES)[number];

export const PROVIDER_CODES = [
  "MAIL_ROUNDCUBE",
  "OUTSYSTEMS",
  "FORTIGATE_VPN",
  "GITHUB_ORG",
  "GOOGLE_DRIVE",
  "PM_TOOL",
  "SOP_EMAIL",
] as const;

export type ProviderCode = (typeof PROVIDER_CODES)[number];

export const EXECUTION_MODES = ["AUTO_API", "MANUAL_TASK"] as const;

export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const PM_PROVIDERS = ["HULY", "JIRA", "TRELLO"] as const;

export type PmProvider = (typeof PM_PROVIDERS)[number];

export const USER_ROLES = ["HR", "INFRA", "ADMIN"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export type ActorRole = UserRole | "SYSTEM";

export interface ActorContext {
  actorType: "USER" | "API_KEY" | "SYSTEM";
  actorId: string | null;
  actorRole: ActorRole;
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

export interface JobScheduler {
  enqueueStageTwo(organizationId: string, subjectId: string): Promise<void>;
  scheduleOffboard(
    organizationId: string,
    subjectId: string,
    effectiveAt: Date,
  ): Promise<void>;
  cancelScheduledOffboard(
    organizationId: string,
    subjectId: string,
    jobIdOverride?: string,
  ): Promise<void>;
  enqueueRevocations(organizationId: string, subjectId: string): Promise<void>;
}
