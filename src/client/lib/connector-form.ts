import {
  getConnectorFieldSpec,
  STANDARD_SPECS,
  type ConnectorFieldDef,
  type ConnectorFieldSpec,
} from "./connector-specs.ts";
import type {
  ExecutionMode,
  MaskedConnectorConfig,
  PmProvider,
  ProviderCode,
} from "./types.ts";

export {
  getConnectorFieldSpec,
  type ConnectorFieldDef,
  type ConnectorFieldSpec,
};

export interface ConnectorFormValues {
  provider: ProviderCode;
  executionMode: ExecutionMode;
  pmProvider: PmProvider;
  isEnabled: boolean;
  fieldA: string;
  fieldB: string;
  fieldC: string;
  secretValue: string;
  secondarySecret: string;
  preservedPublicConfig?: Record<string, unknown>;
}

export function readConnectorPublicField(
  cfg: MaskedConnectorConfig | undefined,
  def: ConnectorFieldDef | undefined,
): string {
  if (!def) {
    return "";
  }
  const val = cfg?.publicConfig[def.key];
  if (typeof val === "string") {
    return val;
  }
  if (typeof val === "number") {
    return String(val);
  }
  return def.defaultValue ?? "";
}

function extractPreservedKeys(
  source: Record<string, unknown> | undefined,
  spec: ConnectorFieldSpec,
): Record<string, unknown> {
  if (!source) return {};
  const formKeys = new Set<string>([spec.fieldA.key]);
  if (spec.fieldB) formKeys.add(spec.fieldB.key);
  if (spec.fieldC) formKeys.add(spec.fieldC.key);
  const preserved: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(source)) {
    if (!formKeys.has(key) && val !== undefined) {
      preserved[key] = val;
    }
  }
  return preserved;
}

export function initialConnectorValues(
  provider: ProviderCode,
  existing: MaskedConnectorConfig | undefined,
): ConnectorFormValues {
  const pmProvider: PmProvider = existing?.pmProvider ?? "HULY";
  const spec = getConnectorFieldSpec(provider, pmProvider);
  return {
    provider,
    executionMode: existing?.executionMode ?? "MANUAL_TASK",
    pmProvider,
    isEnabled: existing?.isEnabled ?? true,
    fieldA: readConnectorPublicField(existing, spec.fieldA),
    fieldB: readConnectorPublicField(existing, spec.fieldB),
    fieldC: readConnectorPublicField(existing, spec.fieldC),
    secretValue: "",
    secondarySecret: "",
    preservedPublicConfig: extractPreservedKeys(existing?.publicConfig, spec),
  };
}

export function resetPmProviderValues(
  prev: ConnectorFormValues,
  nextPmProvider: PmProvider,
  existing?: MaskedConnectorConfig,
): ConnectorFormValues {
  const spec = getConnectorFieldSpec("PM_TOOL", nextPmProvider);
  const defaultMode: ExecutionMode =
    nextPmProvider === "HULY" ? "MANUAL_TASK" : "AUTO_API";
  const preserved =
    existing?.pmProvider === nextPmProvider
      ? extractPreservedKeys(existing.publicConfig, spec)
      : {};
  return {
    ...prev,
    pmProvider: nextPmProvider,
    executionMode: defaultMode,
    fieldA: spec.fieldA.defaultValue ?? "",
    fieldB: spec.fieldB?.defaultValue ?? "",
    fieldC: spec.fieldC?.defaultValue ?? "",
    secretValue: "",
    secondarySecret: "",
    preservedPublicConfig: preserved,
  };
}

function optionalTrimmed(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function omitEmptyEntries(
  entries: Record<string, unknown>,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(entries)) {
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean;
}

function resolvePreservedConfig(
  v: ConnectorFormValues,
  existing?: MaskedConnectorConfig,
): Record<string, unknown> {
  if (
    v.provider === "PM_TOOL" &&
    existing &&
    existing.pmProvider !== v.pmProvider
  ) {
    return {};
  }
  const spec = getConnectorFieldSpec(v.provider, v.pmProvider);
  return extractPreservedKeys(
    existing?.publicConfig ?? v.preservedPublicConfig,
    spec,
  );
}

function buildPmPayload(
  v: ConnectorFormValues,
  existing?: MaskedConnectorConfig,
): Record<string, unknown> {
  const secret = optionalTrimmed(v.secretValue);
  const preserved = resolvePreservedConfig(v, existing);
  if (v.pmProvider === "JIRA") {
    return {
      pmProvider: "JIRA",
      executionMode: v.executionMode,
      isEnabled: v.isEnabled,
      publicConfig: {
        deployment: "cloud",
        ...preserved,
        ...omitEmptyEntries({
          baseUrl: v.fieldB.trim(),
          orgId: optionalTrimmed(v.fieldA),
          projectKey: optionalTrimmed(v.fieldC),
        }),
      },
      secrets: secret ? { apiToken: secret } : {},
      keepExistingSecrets: true,
    };
  }
  if (v.pmProvider === "TRELLO") {
    const apiKey = optionalTrimmed(v.secondarySecret);
    return {
      pmProvider: "TRELLO",
      executionMode: v.executionMode,
      isEnabled: v.isEnabled,
      publicConfig: {
        ...preserved,
        ...omitEmptyEntries({
          workspace: optionalTrimmed(v.fieldA),
          boardId: optionalTrimmed(v.fieldB),
          board: optionalTrimmed(v.fieldC),
        }),
      },
      secrets: omitEmptyEntries({ apiKey, apiToken: secret }),
      keepExistingSecrets: true,
    };
  }
  return {
    pmProvider: "HULY",
    executionMode: v.executionMode,
    isEnabled: v.isEnabled,
    publicConfig: {
      ...preserved,
      ...omitEmptyEntries({
        workspace: optionalTrimmed(v.fieldA) ?? "Engineering",
        baseUrl: optionalTrimmed(v.fieldB),
        notes: optionalTrimmed(v.fieldC),
      }),
    },
    secrets: secret ? { apiToken: secret } : {},
    keepExistingSecrets: true,
  };
}

const SECRET_KEYS: Record<Exclude<ProviderCode, "PM_TOOL">, string | null> = {
  GITHUB_ORG: "githubToken",
  GOOGLE_DRIVE: "clientSecret",
  SOP_EMAIL: "smtpPass",
  MAIL_ROUNDCUBE: null,
  OUTSYSTEMS: null,
  FORTIGATE_VPN: null,
};

function buildStandardPublicConfig(
  v: ConnectorFormValues,
  existing?: MaskedConnectorConfig,
): Record<string, unknown> {
  const preserved = resolvePreservedConfig(v, existing);
  if (v.provider === "SOP_EMAIL") {
    return {
      ...preserved,
      smtpHost: optionalTrimmed(v.fieldA) ?? "mail.example.com",
      fromEmail: optionalTrimmed(v.fieldB) ?? "onboarding@example.com",
      smtpPort: Number.parseInt(v.fieldC.trim() || "587", 10) || 587,
    };
  }
  const spec =
    STANDARD_SPECS[v.provider === "PM_TOOL" ? "MAIL_ROUNDCUBE" : v.provider];
  const entries: Record<string, unknown> = {
    [spec.fieldA.key]: optionalTrimmed(v.fieldA),
  };
  if (spec.fieldB) {
    entries[spec.fieldB.key] = optionalTrimmed(v.fieldB);
  }
  return { ...preserved, ...omitEmptyEntries(entries) };
}

export function buildConnectorPayload(
  v: ConnectorFormValues,
  existing?: MaskedConnectorConfig,
): Record<string, unknown> {
  if (v.provider === "PM_TOOL") {
    return buildPmPayload(v, existing);
  }
  const secretKey = SECRET_KEYS[v.provider];
  const secret = optionalTrimmed(v.secretValue);
  return {
    executionMode: v.executionMode,
    isEnabled: v.isEnabled,
    publicConfig: buildStandardPublicConfig(v, existing),
    ...(secretKey ? { secrets: secret ? { [secretKey]: secret } : {} } : {}),
    keepExistingSecrets: true,
  };
}
