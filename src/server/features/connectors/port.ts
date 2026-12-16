import type {
  DriveFolderConfig,
  ExecutionMode,
  PmTargetConfig,
  ProviderCode,
  SopLinkConfig,
} from "../../shared/types.ts";
import type { DecryptedConnectorConfig } from "./connectors.service.ts";

export interface ProvisionSubjectContext {
  id: string;
  fullName: string;
  personalEmail: string | null;
  companyEmail: string | null;
  googleAccountEmail: string | null;
  githubUsername: string | null;
  division: string;
  roleCode: string;
}

export interface ProvisionEntryContext {
  id: string;
  provider: ProviderCode;
  executionMode: ExecutionMode;
  targetResource: string;
  externalIdentifier: string | null;
  provisionedAt?: Date | null;
}

export interface ProvisionTemplateContext {
  division: string;
  roleCode: string;
  displayName: string;
  githubTeams: string[];
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  emailTemplateBody: string;
}

export interface ProvisionRequest {
  organizationId: string;
  subject: ProvisionSubjectContext;
  entry: ProvisionEntryContext;
  template: ProvisionTemplateContext | null;
  connectorConfig?: DecryptedConnectorConfig | null;
}

export interface RevokeRequest {
  organizationId: string;
  subject: ProvisionSubjectContext;
  entry: ProvisionEntryContext;
  template: ProvisionTemplateContext | null;
  connectorConfig?: DecryptedConnectorConfig | null;
}

export type ProvisionResult =
  | {
      mode: "AUTO_API";
      status: "PROVISIONED";
      externalIdentifier: string | null;
      evidenceNote?: string;
    }
  | {
      mode: "MANUAL_TASK";
      status: "PENDING_EXECUTION";
      evidenceNote?: string;
    }
  | {
      mode: "AUTO_API";
      status: "FAILED";
      errorMessage: string;
    };

export type RevokeResult =
  | {
      mode: "AUTO_API";
      status: "REVOKED";
      evidenceNote?: string;
    }
  | {
      mode: "MANUAL_TASK";
      status: "REVOCATION_PENDING";
      evidenceNote?: string;
    }
  | {
      mode: "AUTO_API";
      status: "REVOCATION_FAILED";
      errorMessage: string;
    };

export interface ProvisioningAdapter {
  provision(ctx: ProvisionRequest): Promise<ProvisionResult>;
  revoke(ctx: RevokeRequest): Promise<RevokeResult>;
}

/**
 * Signals a retryable upstream failure (e.g., 5xx/429 or transient network error) to the job worker.
 */
export class TransientAdapterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransientAdapterError";
  }
}

/**
 * Reads a trimmed non-empty string property from an untyped config record.
 */
export function readNonEmptyString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads a finite number property from an untyped config record.
 */
export function readFiniteNumber(
  record: Record<string, unknown>,
  key: string,
): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Safely parses an HTTP JSON response body, returning null if empty or non-JSON.
 */
export async function readResponseJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text.trim().length === 0) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Returns true when an HTTP status code indicates a transient server or rate-limit condition.
 */
export function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status >= 500;
}
