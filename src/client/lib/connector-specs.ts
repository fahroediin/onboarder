import type { PmProvider, ProviderCode } from "./types.ts";

export interface ConnectorFieldDef {
  key: string;
  label: string;
  defaultValue?: string;
}

export interface ConnectorFieldSpec {
  fieldA: ConnectorFieldDef;
  fieldB?: ConnectorFieldDef;
  fieldC?: ConnectorFieldDef;
  secretLabel?: string;
  secondarySecretLabel?: string;
}

export const STANDARD_SPECS: Record<
  Exclude<ProviderCode, "PM_TOOL">,
  ConnectorFieldSpec
> = {
  GITHUB_ORG: {
    fieldA: { key: "org", label: "Nama Organisasi GitHub" },
    fieldB: { key: "apiBaseUrl", label: "API Base URL (Opsional)" },
    secretLabel: "Token API GitHub (kosongkan jika tetap)",
  },
  GOOGLE_DRIVE: {
    fieldA: { key: "clientId", label: "OAuth Client ID" },
    fieldB: { key: "redirectUri", label: "Redirect URI" },
    secretLabel: "OAuth Client Secret (kosongkan jika tetap)",
  },
  SOP_EMAIL: {
    fieldA: { key: "smtpHost", label: "SMTP Host" },
    fieldB: { key: "fromEmail", label: "Email Pengirim (From)" },
    fieldC: { key: "smtpPort", label: "SMTP Port", defaultValue: "587" },
    secretLabel: "Password SMTP (kosongkan jika tetap)",
  },
  MAIL_ROUNDCUBE: {
    fieldA: { key: "notes", label: "Catatan Operasional" },
  },
  OUTSYSTEMS: {
    fieldA: { key: "notes", label: "Catatan Operasional" },
  },
  FORTIGATE_VPN: {
    fieldA: { key: "notes", label: "Catatan Operasional" },
  },
};

export const PM_SPECS: Record<PmProvider, ConnectorFieldSpec> = {
  HULY: {
    fieldA: {
      key: "workspace",
      label: "Workspace Huly",
      defaultValue: "Engineering",
    },
    fieldB: { key: "baseUrl", label: "Base URL Huly (Opsional)" },
    fieldC: { key: "notes", label: "Catatan Huly (Opsional)" },
    secretLabel: "Token API Huly (kosongkan jika tetap)",
  },
  JIRA: {
    fieldA: {
      key: "orgId",
      label: "Jira Org ID (Opsional jika Project Key diisi)",
    },
    fieldB: { key: "baseUrl", label: "Base URL Jira" },
    fieldC: { key: "projectKey", label: "Project Key Jira" },
    secretLabel: "API Token Jira (kosongkan jika tetap)",
  },
  TRELLO: {
    fieldA: { key: "workspace", label: "Workspace Trello (Opsional)" },
    fieldB: { key: "boardId", label: "Board ID Trello (Opsional)" },
    fieldC: { key: "board", label: "Nama Board Trello" },
    secretLabel: "Trello API Token (kosongkan jika tetap)",
    secondarySecretLabel: "Trello API Key (kosongkan jika tetap)",
  },
};

export function getConnectorFieldSpec(
  provider: ProviderCode,
  pmProvider: PmProvider,
): ConnectorFieldSpec {
  if (provider === "PM_TOOL") {
    return PM_SPECS[pmProvider];
  }
  return STANDARD_SPECS[provider];
}
