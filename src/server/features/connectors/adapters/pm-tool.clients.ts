import { z } from "zod";
import {
  isTransientHttpStatus,
  readNonEmptyString,
  readResponseJson,
  TransientAdapterError,
  type ProvisionRequest,
  type ProvisionResult,
  type RevokeRequest,
  type RevokeResult,
} from "../port.ts";
import type { DecryptedConnectorConfig } from "../connectors.service.ts";

const pmIdSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    accountId: z.string().optional(),
    key: z.string().optional(),
    name: z.string().optional(),
    memberId: z.string().optional(),
  })
  .passthrough();

export function extractPmEmail(
  ctx: ProvisionRequest | RevokeRequest,
): string | null {
  return (
    ctx.subject.companyEmail?.trim() ||
    ctx.subject.personalEmail?.trim() ||
    null
  );
}

export function extractPmToken(cfg: DecryptedConnectorConfig): string | null {
  return cfg.secrets["pmApiToken"] ?? cfg.secrets["apiToken"] ?? null;
}

export async function handlePmApiError(
  res: Response,
  label: string,
): Promise<string> {
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(`${label} failed (${res.status})`);
  }
  const body = await readResponseJson(res);
  return `${label} failed with status ${res.status}${body ? "" : "."}`;
}

export function extractExternalId(raw: unknown, fallback: string): string {
  const parsed = pmIdSchema.safeParse(raw);
  if (!parsed.success) return fallback;
  const { accountId, id, memberId, key, name } = parsed.data;
  if (accountId) return accountId;
  if (memberId) return memberId;
  if (id !== undefined) return String(id);
  return key ?? name ?? fallback;
}

export async function provisionHuly(
  fetchFn: typeof fetch,
  cfg: DecryptedConnectorConfig,
  ctx: ProvisionRequest,
): Promise<ProvisionResult> {
  const baseUrl = readNonEmptyString(cfg.config.publicConfig, "baseUrl");
  const email = extractPmEmail(ctx);
  if (!baseUrl || !email) {
    return {
      mode: "AUTO_API",
      status: "FAILED",
      errorMessage:
        "Huly AUTO_API requires publicConfig.baseUrl and subject email.",
    };
  }
  const token = extractPmToken(cfg);
  const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/members`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      email,
      fullName: ctx.subject.fullName,
      targets: ctx.template?.pmTargets ?? [],
    }),
  });
  if (!res.ok) {
    return {
      mode: "AUTO_API",
      status: "FAILED",
      errorMessage: await handlePmApiError(res, "Huly provision"),
    };
  }
  return {
    mode: "AUTO_API",
    status: "PROVISIONED",
    externalIdentifier: extractExternalId(await readResponseJson(res), email),
  };
}

export async function revokeHuly(
  fetchFn: typeof fetch,
  cfg: DecryptedConnectorConfig,
  ctx: RevokeRequest,
): Promise<RevokeResult> {
  const baseUrl = readNonEmptyString(cfg.config.publicConfig, "baseUrl");
  const target = ctx.entry.externalIdentifier ?? extractPmEmail(ctx);
  if (!baseUrl || !target) {
    return {
      mode: "AUTO_API",
      status: "REVOCATION_FAILED",
      errorMessage:
        "Huly AUTO_API revocation requires baseUrl and member identifier.",
    };
  }
  const token = extractPmToken(cfg);
  const res = await fetchFn(
    `${baseUrl.replace(/\/+$/, "")}/members/${encodeURIComponent(target)}`,
    {
      method: "DELETE",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    },
  );
  if (res.ok || res.status === 404) {
    return { mode: "AUTO_API", status: "REVOKED" };
  }
  return {
    mode: "AUTO_API",
    status: "REVOCATION_FAILED",
    errorMessage: await handlePmApiError(res, "Huly revoke"),
  };
}

function buildJiraAuthHeader(
  cfg: DecryptedConnectorConfig,
  token: string,
): string {
  const userEmail = readNonEmptyString(cfg.config.publicConfig, "userEmail");
  if (userEmail) {
    return `Basic ${Buffer.from(`${userEmail}:${token}`).toString("base64")}`;
  }
  return `Bearer ${token}`;
}

export async function provisionJira(
  fetchFn: typeof fetch,
  cfg: DecryptedConnectorConfig,
  ctx: ProvisionRequest,
): Promise<ProvisionResult> {
  const baseUrl = readNonEmptyString(cfg.config.publicConfig, "baseUrl");
  const token = extractPmToken(cfg);
  const email = extractPmEmail(ctx);
  if (!baseUrl || !token || !email) {
    return {
      mode: "AUTO_API",
      status: "FAILED",
      errorMessage:
        "Jira provisioning requires baseUrl, API token, and subject email.",
    };
  }
  const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/rest/api/3/user`, {
    method: "POST",
    headers: {
      authorization: buildJiraAuthHeader(cfg, token),
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      emailAddress: email,
      displayName: ctx.subject.fullName,
      products: ["jira-software"],
    }),
  });
  if (!res.ok) {
    return {
      mode: "AUTO_API",
      status: "FAILED",
      errorMessage: await handlePmApiError(res, "Jira provision"),
    };
  }
  return {
    mode: "AUTO_API",
    status: "PROVISIONED",
    externalIdentifier: extractExternalId(await readResponseJson(res), email),
  };
}

export async function revokeJira(
  fetchFn: typeof fetch,
  cfg: DecryptedConnectorConfig,
  ctx: RevokeRequest,
): Promise<RevokeResult> {
  const baseUrl = readNonEmptyString(cfg.config.publicConfig, "baseUrl");
  const token = extractPmToken(cfg);
  const accountId = ctx.entry.externalIdentifier ?? extractPmEmail(ctx);
  if (!baseUrl || !token || !accountId) {
    return {
      mode: "AUTO_API",
      status: "REVOCATION_FAILED",
      errorMessage:
        "Jira revocation requires baseUrl, API token, and accountId.",
    };
  }
  const res = await fetchFn(
    `${baseUrl.replace(/\/+$/, "")}/rest/api/3/user?accountId=${encodeURIComponent(accountId)}`,
    {
      method: "DELETE",
      headers: { authorization: buildJiraAuthHeader(cfg, token) },
    },
  );
  if (res.ok || res.status === 404) {
    return { mode: "AUTO_API", status: "REVOKED" };
  }
  return {
    mode: "AUTO_API",
    status: "REVOCATION_FAILED",
    errorMessage: await handlePmApiError(res, "Jira revoke"),
  };
}
