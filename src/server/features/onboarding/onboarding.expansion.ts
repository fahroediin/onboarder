import type { RoleTemplateRecord } from "../templates/templates.repo.ts";
import type {
  ExecutionMode,
  LedgerStatus,
  ProviderCode,
  SubjectStatus,
} from "../../shared/types.ts";

const STAGE_ONE_PROVIDERS: ReadonlySet<ProviderCode> = new Set([
  "MAIL_ROUNDCUBE",
  "OUTSYSTEMS",
  "FORTIGATE_VPN",
]);

const DEFAULT_EXECUTION_MODE: Record<ProviderCode, ExecutionMode> = {
  MAIL_ROUNDCUBE: "MANUAL_TASK",
  OUTSYSTEMS: "MANUAL_TASK",
  FORTIGATE_VPN: "MANUAL_TASK",
  GITHUB_ORG: "AUTO_API",
  GOOGLE_DRIVE: "AUTO_API",
  PM_TOOL: "MANUAL_TASK",
  SOP_EMAIL: "AUTO_API",
};

export interface PlannedLedgerEntry {
  provider: ProviderCode;
  executionMode: ExecutionMode;
  stage: 1 | 2;
  targetResource: string;
  status: LedgerStatus;
}

function joinNonEmpty(items: ReadonlyArray<string>, fallback: string): string {
  return items.length > 0 ? items.join(", ") : fallback;
}

const TARGET_RESOURCE_RESOLVERS: Record<
  ProviderCode,
  (template: RoleTemplateRecord, companyEmail: string | null) => string
> = {
  MAIL_ROUNDCUBE: (_template, companyEmail) =>
    companyEmail ?? "roundcube-mailbox:pending",
  OUTSYSTEMS: (template) =>
    `outsystems:${template.division}/${template.roleCode}`,
  FORTIGATE_VPN: (template) =>
    `fortigate-vpn:${template.division}/${template.roleCode}`,
  GITHUB_ORG: (template) => joinNonEmpty(template.githubTeams, "github-org"),
  GOOGLE_DRIVE: (template) =>
    joinNonEmpty(
      template.driveFolders.map(
        (folder) => `${folder.label} (${folder.permissionRole})`,
      ),
      "google-drive",
    ),
  PM_TOOL: (template) =>
    joinNonEmpty(
      template.pmTargets.map(
        (target) => `${target.workspace}/${target.project}`,
      ),
      "pm-tool",
    ),
  SOP_EMAIL: (template) =>
    joinNonEmpty(
      template.sopLinks.map((link) => link.title),
      "sop-welcome-email",
    ),
};

/**
 * Expands a role template into Stage 1 and Stage 2 ledger entries.
 */
export function buildLedgerExpansion(
  template: RoleTemplateRecord,
  options: {
    companyEmail: string | null;
    executionModes?: Partial<Record<ProviderCode, ExecutionMode>>;
  },
): { initialSubjectStatus: SubjectStatus; entries: PlannedLedgerEntry[] } {
  const hasCompanyEmail = options.companyEmail !== null;
  const initialSubjectStatus: SubjectStatus = hasCompanyEmail
    ? "ONBOARDING_STAGE_2"
    : "ONBOARDING_STAGE_1";

  const entries: PlannedLedgerEntry[] = template.requiredAccounts.map(
    (provider) => {
      const isStageOne = STAGE_ONE_PROVIDERS.has(provider);
      const stage: 1 | 2 = isStageOne ? 1 : 2;
      const status: LedgerStatus = isStageOne
        ? "PENDING_EXECUTION"
        : hasCompanyEmail
          ? "PENDING_EXECUTION"
          : "PENDING_PREREQUISITE";
      const executionMode =
        options.executionModes?.[provider] ?? DEFAULT_EXECUTION_MODE[provider];

      return {
        provider,
        executionMode,
        stage,
        targetResource: TARGET_RESOURCE_RESOLVERS[provider](
          template,
          options.companyEmail,
        ),
        status,
      };
    },
  );

  return { initialSubjectStatus, entries };
}
