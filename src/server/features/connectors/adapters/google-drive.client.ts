import { z } from "zod";
import type { DriveFolderConfig } from "../../../shared/types.ts";
import {
  isTransientHttpStatus,
  readNonEmptyString,
  readResponseJson,
  TransientAdapterError,
  type ProvisionRequest,
  type RevokeRequest,
} from "../port.ts";

const accessTokenSchema = z.object({ access_token: z.string().min(1) });
const permissionIdSchema = z.object({ id: z.string().min(1) });
const googleErrorSchema = z.object({
  error: z
    .object({
      message: z.string().optional(),
      errors: z.array(z.object({ reason: z.string().optional() })).optional(),
    })
    .optional(),
});

export interface DriveSettings {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tokenUrl: string;
  driveBaseUrl: string;
  allowCompanyEmailFallback: boolean;
  supportsAllDrives: boolean;
}

export function resolveDriveSettings(
  ctx: ProvisionRequest | RevokeRequest,
): { ok: true; value: DriveSettings } | { ok: false; error: string } {
  const cfg = ctx.connectorConfig;
  if (!cfg || !cfg.config.isEnabled) {
    return {
      ok: false,
      error: "Google Drive connector is not configured or disabled.",
    };
  }
  const clientId = readNonEmptyString(cfg.config.publicConfig, "clientId");
  const clientSecret = cfg.secrets["clientSecret"];
  const refreshToken = cfg.secrets["googleRefreshToken"];
  if (!clientId || !clientSecret || !refreshToken) {
    return {
      ok: false,
      error:
        "Google Drive OAuth2 credentials (clientId, clientSecret, googleRefreshToken) are incomplete.",
    };
  }
  const tokenUrl =
    readNonEmptyString(cfg.config.publicConfig, "tokenUrl") ??
    "https://oauth2.googleapis.com/token";
  const driveBaseUrl =
    readNonEmptyString(cfg.config.publicConfig, "driveBaseUrl") ??
    "https://www.googleapis.com";
  return {
    ok: true,
    value: {
      clientId,
      clientSecret,
      refreshToken,
      tokenUrl,
      driveBaseUrl: driveBaseUrl.replace(/\/+$/, ""),
      allowCompanyEmailFallback:
        cfg.config.publicConfig["allowCompanyEmailFallback"] === true,
      supportsAllDrives: cfg.config.publicConfig["supportsAllDrives"] === true,
    },
  };
}

export async function exchangeRefreshToken(
  fetchFn: typeof fetch,
  settings: DriveSettings,
): Promise<{ ok: true; accessToken: string } | { ok: false; error: string }> {
  const body = new URLSearchParams({
    client_id: settings.clientId,
    client_secret: settings.clientSecret,
    refresh_token: settings.refreshToken,
    grant_type: "refresh_token",
  });
  const res = await fetchFn(settings.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(
      `Google OAuth refresh failed (${res.status})`,
    );
  }
  if (!res.ok) {
    return {
      ok: false,
      error: `Google OAuth refresh token exchange failed (${res.status}). Re-authorize Google Drive connector.`,
    };
  }
  const parsed = accessTokenSchema.safeParse(await readResponseJson(res));
  if (!parsed.success) {
    return { ok: false, error: "Google OAuth response missing access_token." };
  }
  return { ok: true, accessToken: parsed.data.access_token };
}

function formatDriveShareError(status: number, rawBody: unknown): string {
  const parsed = googleErrorSchema.safeParse(rawBody);
  const reasons = parsed.success
    ? (parsed.data.error?.errors ?? []).map((e) => e.reason ?? "")
    : [];
  const message = parsed.success ? (parsed.data.error?.message ?? "") : "";
  if (
    reasons.includes("invalidSharingRequest") ||
    message.includes("invalidSharingRequest")
  ) {
    return "Google Drive sharing failed (invalidSharingRequest): target email is not a valid Google account. Update googleAccountEmail and retry.";
  }
  return `Google Drive permission creation failed with status ${status}${
    message ? `: ${message}` : "."
  }`;
}

export async function shareDriveFolder(
  fetchFn: typeof fetch,
  settings: DriveSettings,
  accessToken: string,
  folder: DriveFolderConfig,
  emailAddress: string,
): Promise<{ ok: true; pair: string } | { ok: false; error: string }> {
  const suffix = settings.supportsAllDrives ? "?supportsAllDrives=true" : "";
  const url = `${settings.driveBaseUrl}/drive/v3/files/${encodeURIComponent(folder.folderId)}/permissions${suffix}`;
  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      type: "user",
      role: folder.permissionRole,
      emailAddress,
    }),
  });
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(
      `Google Drive share failed (${res.status})`,
    );
  }
  const json = await readResponseJson(res);
  if (!res.ok) {
    return { ok: false, error: formatDriveShareError(res.status, json) };
  }
  const parsed = permissionIdSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      error: `Google Drive permission response missing id for folder ${folder.folderId}.`,
    };
  }
  return { ok: true, pair: `${folder.folderId}:${parsed.data.id}` };
}

export function parsePermissionPairs(
  externalIdentifier: string | null,
): Array<{ folderId: string; permissionId: string }> {
  if (!externalIdentifier) return [];
  const pairs: Array<{ folderId: string; permissionId: string }> = [];
  for (const token of externalIdentifier.split(",")) {
    const trimmed = token.trim();
    const sep = trimmed.indexOf(":");
    if (sep <= 0 || sep === trimmed.length - 1) continue;
    pairs.push({
      folderId: trimmed.slice(0, sep),
      permissionId: trimmed.slice(sep + 1),
    });
  }
  return pairs;
}
