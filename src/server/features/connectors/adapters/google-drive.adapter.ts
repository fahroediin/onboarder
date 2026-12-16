import {
  isTransientHttpStatus,
  TransientAdapterError,
  type ProvisioningAdapter,
  type ProvisionRequest,
  type ProvisionResult,
  type RevokeRequest,
  type RevokeResult,
} from "../port.ts";
import {
  exchangeRefreshToken,
  parsePermissionPairs,
  resolveDriveSettings,
  shareDriveFolder,
} from "./google-drive.client.ts";

export interface GoogleDriveAdapterDeps {
  fetchFn?: typeof fetch;
}

function resolveTargetGoogleEmail(
  ctx: ProvisionRequest,
  allowFallback: boolean,
): string | null {
  const primary = ctx.subject.googleAccountEmail?.trim();
  if (primary) return primary;
  if (allowFallback) {
    const company = ctx.subject.companyEmail?.trim();
    return company || null;
  }
  return null;
}

/**
 * Creates a Google Drive adapter using OAuth2 refresh tokens to share and revoke folder permissions.
 */
export function createGoogleDriveAdapter(
  deps: GoogleDriveAdapterDeps = {},
): ProvisioningAdapter {
  const fetchFn = deps.fetchFn ?? fetch;

  return {
    async provision(ctx: ProvisionRequest): Promise<ProvisionResult> {
      const settingsRes = resolveDriveSettings(ctx);
      if (!settingsRes.ok) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: settingsRes.error,
        };
      }
      const settings = settingsRes.value;
      const email = resolveTargetGoogleEmail(
        ctx,
        settings.allowCompanyEmailFallback,
      );
      if (!email) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage:
            "Missing googleAccountEmail for Google Drive sharing. Set a Google-enabled googleAccountEmail on the subject and retry.",
        };
      }
      const folders = ctx.template?.driveFolders ?? [];
      if (folders.length === 0) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage:
            "No Google Drive folders are configured on the role template.",
        };
      }

      const tokenRes = await exchangeRefreshToken(fetchFn, settings);
      if (!tokenRes.ok) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: tokenRes.error,
        };
      }

      const pairs: string[] = [];
      for (const folder of folders) {
        const shared = await shareDriveFolder(
          fetchFn,
          settings,
          tokenRes.accessToken,
          folder,
          email,
        );
        if (!shared.ok) {
          return {
            mode: "AUTO_API",
            status: "FAILED",
            errorMessage: shared.error,
          };
        }
        pairs.push(shared.pair);
      }

      return {
        mode: "AUTO_API",
        status: "PROVISIONED",
        externalIdentifier: pairs.join(","),
      };
    },

    async revoke(ctx: RevokeRequest): Promise<RevokeResult> {
      if (
        !ctx.entry.externalIdentifier &&
        (ctx.entry.provisionedAt ?? null) === null
      ) {
        return {
          mode: "AUTO_API",
          status: "REVOKED",
          evidenceNote:
            "Tidak perlu pencabutan karena akses Google Drive belum pernah berhasil di-provision.",
        };
      }
      const settingsRes = resolveDriveSettings(ctx);
      if (!settingsRes.ok) {
        return {
          mode: "AUTO_API",
          status: "REVOCATION_FAILED",
          errorMessage: settingsRes.error,
        };
      }
      const pairs = parsePermissionPairs(ctx.entry.externalIdentifier);
      if (pairs.length === 0) {
        return {
          mode: "AUTO_API",
          status: "REVOCATION_FAILED",
          errorMessage:
            "Missing stored Google Drive permission identifiers to revoke.",
        };
      }
      const settings = settingsRes.value;
      const tokenRes = await exchangeRefreshToken(fetchFn, settings);
      if (!tokenRes.ok) {
        return {
          mode: "AUTO_API",
          status: "REVOCATION_FAILED",
          errorMessage: tokenRes.error,
        };
      }

      const suffix = settings.supportsAllDrives
        ? "?supportsAllDrives=true"
        : "";
      for (const pair of pairs) {
        const url = `${settings.driveBaseUrl}/drive/v3/files/${encodeURIComponent(pair.folderId)}/permissions/${encodeURIComponent(pair.permissionId)}${suffix}`;
        const res = await fetchFn(url, {
          method: "DELETE",
          headers: { authorization: `Bearer ${tokenRes.accessToken}` },
        });
        if (isTransientHttpStatus(res.status)) {
          throw new TransientAdapterError(
            `Google Drive revoke failed (${res.status})`,
          );
        }
        if (!res.ok && res.status !== 404) {
          return {
            mode: "AUTO_API",
            status: "REVOCATION_FAILED",
            errorMessage: `Google Drive permission deletion failed (${res.status}) for ${pair.folderId}.`,
          };
        }
      }

      return { mode: "AUTO_API", status: "REVOKED" };
    },
  };
}
