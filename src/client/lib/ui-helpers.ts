import type {
  LedgerStatus,
  NavTabId,
  ProviderCode,
  SubjectStatus,
  UserRole,
} from "./types.ts";

export interface BatchOffboardParsedLine {
  query: string;
  effectiveAt?: string;
}

export interface TemplateRequirementsView {
  requiredAccounts: ReadonlyArray<string>;
}

export interface OnboardingValidationInput {
  fullName: string;
  division: string;
  roleCode: string;
  githubUsername?: string;
}

export const ALL_PROVIDER_CODES: ReadonlyArray<ProviderCode> = [
  "MAIL_ROUNDCUBE",
  "OUTSYSTEMS",
  "FORTIGATE_VPN",
  "GITHUB_ORG",
  "GOOGLE_DRIVE",
  "PM_TOOL",
  "SOP_EMAIL",
];

export const NAV_TAB_LABELS: Record<NavTabId, string> = {
  monitoring: "Monitoring Offboarding",
  onboarding: "Request Onboarding",
  offboarding: "Offboarding Satuan & Batch",
  infra: "Antrean Tugas Infra",
  templates: "Konfigurasi Role & SOP",
  connectors: "Pengaturan Konektor & API Key HRIS",
};

const ROLE_NAV_TABS: Record<UserRole, NavTabId[]> = {
  HR: ["monitoring", "onboarding", "offboarding"],
  INFRA: ["infra", "monitoring"],
  ADMIN: [
    "monitoring",
    "onboarding",
    "offboarding",
    "infra",
    "templates",
    "connectors",
  ],
};

const SUBJECT_STATUS_LABELS: Record<SubjectStatus, string> = {
  ONBOARDING_STAGE_1: "Onboarding Tahap 1",
  ONBOARDING_STAGE_2: "Onboarding Tahap 2",
  ACTIVE: "Aktif",
  OFFBOARDING_SCHEDULED: "Offboarding Terjadwal",
  OFFBOARDING_IN_PROGRESS: "Offboarding Berjalan",
  OFFBOARDED: "Selesai Offboarding",
};

const LEDGER_STATUS_LABELS: Record<LedgerStatus, string> = {
  PENDING_PREREQUISITE: "Menunggu Prasyarat Email",
  PENDING_EXECUTION: "Menunggu Eksekusi",
  PROVISIONED: "Aktif / Terbuka",
  FAILED: "Gagal Provisioning",
  REVOCATION_SCHEDULED: "Pencabutan Terjadwal",
  REVOCATION_PENDING: "Menunggu Pencabutan",
  REVOKED: "Sudah Dicabut",
  REVOCATION_FAILED: "Gagal Pencabutan",
};

const PROVIDER_LABELS: Record<ProviderCode, string> = {
  MAIL_ROUNDCUBE: "Email Perusahaan (Roundcube)",
  OUTSYSTEMS: "Akun OutSystems",
  FORTIGATE_VPN: "VPN FortiGate",
  GITHUB_ORG: "GitHub Organization",
  GOOGLE_DRIVE: "Google Drive",
  PM_TOOL: "Project Management Tool",
  SOP_EMAIL: "Email SOP & Panduan",
};

/**
 * Parses multi-line batch offboarding text (`Nama | YYYY-MM-DD` or plain `Nama`) into structured items.
 */
export function parseBatchOffboardInput(
  rawText: string,
  sharedEffectiveAt?: string,
): BatchOffboardParsedLine[] {
  const fallbackDate = sharedEffectiveAt?.trim() || undefined;
  const lines = rawText.split(/\r?\n/);
  const parsed: BatchOffboardParsedLine[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }
    const pipeIndex = trimmed.indexOf("|");
    if (pipeIndex === -1) {
      parsed.push({ query: trimmed, effectiveAt: fallbackDate });
      continue;
    }
    const query = trimmed.slice(0, pipeIndex).trim();
    const rawDate = trimmed.slice(pipeIndex + 1).trim();
    if (!query) {
      continue;
    }
    parsed.push({
      query,
      effectiveAt: rawDate || fallbackDate,
    });
  }

  return parsed;
}

/**
 * Returns true when the selected role template requires a GitHub username (`GITHUB_ORG`).
 */
export function requiresGithubUsername(
  template: TemplateRequirementsView | null | undefined,
): boolean {
  if (!template) {
    return false;
  }
  return template.requiredAccounts.includes("GITHUB_ORG");
}

/**
 * Returns true when the selected role template includes Google Drive sharing (`GOOGLE_DRIVE`).
 */
export function requiresGoogleAccountEmail(
  template: TemplateRequirementsView | null | undefined,
): boolean {
  if (!template) {
    return false;
  }
  return template.requiredAccounts.includes("GOOGLE_DRIVE");
}

/**
 * Validates onboarding form fields against selected template requirements in Bahasa Indonesia.
 */
export function validateOnboardingFormInput(
  input: OnboardingValidationInput,
  template: TemplateRequirementsView | null | undefined,
): string | null {
  if (!input.fullName.trim()) {
    return "Nama lengkap wajib diisi.";
  }
  if (!input.division.trim() || !input.roleCode.trim()) {
    return "Divisi dan kode role wajib dipilih.";
  }
  if (requiresGithubUsername(template) && !input.githubUsername?.trim()) {
    return "Username GitHub wajib diisi karena template role mencakup akses GitHub Organization.";
  }
  return null;
}

/**
 * Returns ordered navigation tabs permitted for the active user role.
 */
export function getVisibleNavTabs(role: UserRole): NavTabId[] {
  return [...ROLE_NAV_TABS[role]];
}

/**
 * Maps internal subject status codes to Indonesian labels.
 */
export function translateSubjectStatus(status: SubjectStatus): string {
  return SUBJECT_STATUS_LABELS[status];
}

/**
 * Maps internal access ledger status codes to Indonesian labels.
 */
export function translateLedgerStatus(status: LedgerStatus): string {
  return LEDGER_STATUS_LABELS[status];
}

/**
 * Maps provider codes to human-readable Indonesian labels.
 */
export function translateProviderLabel(provider: ProviderCode): string {
  return PROVIDER_LABELS[provider];
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function formatDateOnlyWib(trimmed: string): string | null {
  const match = DATE_ONLY_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }
  const [, yStr = "0", mStr = "0", dStr = "0"] = match;
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const day = Number.parseInt(dStr, 10);
  const utcDate = new Date(Date.UTC(year, month - 1, day, 10, 0, 0, 0));
  const isValidCalendarDate =
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day;
  if (!isValidCalendarDate) {
    return trimmed;
  }
  const dateLabel = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(utcDate);
  return `${dateLabel}, 17.00 WIB`;
}

/**
 * Formats an ISO timestamp or `YYYY-MM-DD` string for Jakarta/WIB display without em dashes.
 */
export function formatDateTimeId(value: string | null | undefined): string {
  if (!value) {
    return "Belum ditentukan";
  }
  const trimmed = value.trim();
  const dateOnlyLabel = formatDateOnlyWib(trimmed);
  if (dateOnlyLabel !== null) {
    return dateOnlyLabel;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/**
 * Splits a comma-separated string into trimmed non-empty entries.
 */
export function splitCsvList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
