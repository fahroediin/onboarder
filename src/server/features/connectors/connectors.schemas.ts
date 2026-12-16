import { z } from "zod";
import { ValidationError } from "../../shared/errors.ts";
import {
  EXECUTION_MODES,
  PROVIDER_CODES,
  type ExecutionMode,
  type PmProvider,
  type ProviderCode,
} from "../../shared/types.ts";
import { httpUrlSchema } from "../../shared/validation.ts";

export const providerCodeParamSchema = z.enum(PROVIDER_CODES);

const optionalSecretMapSchema = z.record(z.string()).optional();

const hulySchema = z.object({
  pmProvider: z.literal("HULY"),
  executionMode: z.enum(EXECUTION_MODES).default("MANUAL_TASK"),
  isEnabled: z.boolean().default(true),
  publicConfig: z
    .object({
      workspace: z.string().trim().min(1).optional(),
      baseUrl: httpUrlSchema("Huly baseUrl must use http or https").optional(),
      notes: z.string().optional(),
    })
    .passthrough()
    .default({}),
  secrets: z
    .object({
      pmApiToken: z.string().optional(),
      apiToken: z.string().optional(),
    })
    .optional(),
  keepExistingSecrets: z.boolean().default(true),
});

const jiraSchema = z.object({
  pmProvider: z.literal("JIRA"),
  executionMode: z.enum(EXECUTION_MODES).default("AUTO_API"),
  isEnabled: z.boolean().default(true),
  publicConfig: z
    .object({
      deployment: z.enum(["cloud", "datacenter"]),
      baseUrl: httpUrlSchema("Jira baseUrl must use http or https"),
      orgId: z.string().trim().min(1).optional(),
      projectKey: z.string().trim().min(1).optional(),
      userEmail: z.string().trim().email().optional(),
    })
    .passthrough()
    .refine((val) => Boolean(val.orgId || val.projectKey), {
      message: "Jira configuration requires orgId or projectKey",
    }),
  secrets: z
    .object({
      pmApiToken: z.string().optional(),
      apiToken: z.string().optional(),
    })
    .optional(),
  keepExistingSecrets: z.boolean().default(true),
});

const trelloSchema = z.object({
  pmProvider: z.literal("TRELLO"),
  executionMode: z.enum(EXECUTION_MODES).default("AUTO_API"),
  isEnabled: z.boolean().default(true),
  publicConfig: z
    .object({
      workspace: z.string().trim().min(1).optional(),
      board: z.string().trim().min(1).optional(),
      boardId: z.string().trim().min(1).optional(),
    })
    .passthrough()
    .refine((val) => Boolean(val.workspace || val.board || val.boardId), {
      message: "Trello configuration requires workspace or board",
    }),
  secrets: z
    .object({
      apiKey: z.string().optional(),
      apiToken: z.string().optional(),
      pmApiToken: z.string().optional(),
    })
    .optional(),
  keepExistingSecrets: z.boolean().default(true),
});

export const pmToolInputSchema = z.discriminatedUnion("pmProvider", [
  hulySchema,
  jiraSchema,
  trelloSchema,
]);

export const standardConnectorInputSchema = z.object({
  executionMode: z.enum(EXECUTION_MODES).optional(),
  isEnabled: z.boolean().default(true),
  publicConfig: z.record(z.unknown()).default({}),
  secrets: optionalSecretMapSchema,
  keepExistingSecrets: z.boolean().default(true),
});

export interface ParsedConnectorInput {
  executionMode: ExecutionMode;
  pmProvider: PmProvider | null;
  isEnabled: boolean;
  publicConfig: Record<string, unknown>;
  incomingSecrets: Record<string, string | undefined>;
  keepExistingSecrets: boolean;
}

const DEFAULT_EXECUTION_MODE: Record<ProviderCode, ExecutionMode> = {
  MAIL_ROUNDCUBE: "MANUAL_TASK",
  OUTSYSTEMS: "MANUAL_TASK",
  FORTIGATE_VPN: "MANUAL_TASK",
  GITHUB_ORG: "AUTO_API",
  GOOGLE_DRIVE: "AUTO_API",
  PM_TOOL: "MANUAL_TASK",
  SOP_EMAIL: "AUTO_API",
};

/**
 * Validates raw connector configuration input based on the target provider.
 */
export function parseConnectorInput(
  provider: ProviderCode,
  input: unknown,
): ParsedConnectorInput {
  if (provider === "PM_TOOL") {
    const parsed = pmToolInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid PM_TOOL connector configuration",
        parsed.error.flatten(),
      );
    }
    return {
      executionMode: parsed.data.executionMode,
      pmProvider: parsed.data.pmProvider,
      isEnabled: parsed.data.isEnabled,
      publicConfig: parsed.data.publicConfig,
      incomingSecrets: parsed.data.secrets ?? {},
      keepExistingSecrets: parsed.data.keepExistingSecrets,
    };
  }

  const parsed = standardConnectorInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(
      `Invalid ${provider} connector configuration`,
      parsed.error.flatten(),
    );
  }
  return {
    executionMode:
      parsed.data.executionMode ?? DEFAULT_EXECUTION_MODE[provider],
    pmProvider: null,
    isEnabled: parsed.data.isEnabled,
    publicConfig: parsed.data.publicConfig,
    incomingSecrets: parsed.data.secrets ?? {},
    keepExistingSecrets: parsed.data.keepExistingSecrets,
  };
}

/**
 * Validates required post-merge secrets for providers whose execution mode requires API credentials.
 */
export function assertRequiredProviderSecrets(
  provider: ProviderCode,
  pmProvider: PmProvider | null,
  executionMode: ExecutionMode,
  mergedSecrets: Record<string, string>,
): void {
  if (provider !== "PM_TOOL" || executionMode !== "AUTO_API") {
    return;
  }
  if (pmProvider === "JIRA") {
    const token = mergedSecrets["pmApiToken"] ?? mergedSecrets["apiToken"];
    if (!token) {
      throw new ValidationError(
        "Jira AUTO_API configuration requires apiToken",
      );
    }
    return;
  }
  if (pmProvider === "TRELLO") {
    const apiKey = mergedSecrets["apiKey"];
    const apiToken = mergedSecrets["apiToken"] ?? mergedSecrets["pmApiToken"];
    if (!apiKey || !apiToken) {
      throw new ValidationError(
        "Trello AUTO_API configuration requires apiKey and apiToken",
      );
    }
  }
}
