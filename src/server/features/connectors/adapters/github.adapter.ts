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
  buildGithubHeaders,
  createOrgInvitation,
  lookupGithubUserId,
  resolveGithubSettings,
  resolveTeamIds,
} from "./github.client.ts";

export interface GithubAdapterDeps {
  fetchFn?: typeof fetch;
}

function extractGithubUsername(ctx: RevokeRequest): string | null {
  const ext = ctx.entry.externalIdentifier?.trim();
  if (ext) {
    const [username] = ext.split("|");
    if (username && username.trim().length > 0) {
      return username.trim();
    }
  }
  return ctx.subject.githubUsername?.trim() || null;
}

/**
 * Creates a GitHub Organization provisioning adapter using REST user lookup, team resolution, and org invitations.
 */
export function createGithubAdapter(
  deps: GithubAdapterDeps = {},
): ProvisioningAdapter {
  const fetchFn = deps.fetchFn ?? fetch;

  return {
    async provision(ctx: ProvisionRequest): Promise<ProvisionResult> {
      const settingsRes = resolveGithubSettings(ctx);
      if (!settingsRes.ok) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: settingsRes.error,
        };
      }
      const username = ctx.subject.githubUsername?.trim();
      if (!username) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage:
            "Subject githubUsername is required for GitHub Org provisioning.",
        };
      }

      const settings = settingsRes.value;
      const userRes = await lookupGithubUserId(fetchFn, settings, username);
      if (!userRes.ok) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: userRes.error,
        };
      }

      let teamIds: number[];
      try {
        teamIds = await resolveTeamIds(
          fetchFn,
          settings,
          ctx.template?.githubTeams ?? [],
        );
      } catch (err) {
        if (err instanceof TransientAdapterError) throw err;
        const msg =
          err instanceof Error ? err.message : "Failed to resolve GitHub teams";
        return { mode: "AUTO_API", status: "FAILED", errorMessage: msg };
      }

      const inviteRes = await createOrgInvitation(
        fetchFn,
        settings,
        userRes.id,
        teamIds,
      );
      if (!inviteRes.ok) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: inviteRes.error,
        };
      }
      return {
        mode: "AUTO_API",
        status: "PROVISIONED",
        externalIdentifier: `${username}|${inviteRes.invitationId}`,
      };
    },

    async revoke(ctx: RevokeRequest): Promise<RevokeResult> {
      const settingsRes = resolveGithubSettings(ctx);
      if (!settingsRes.ok) {
        return {
          mode: "AUTO_API",
          status: "REVOCATION_FAILED",
          errorMessage: settingsRes.error,
        };
      }
      const username = extractGithubUsername(ctx);
      if (!username) {
        return {
          mode: "AUTO_API",
          status: "REVOCATION_FAILED",
          errorMessage:
            "Missing GitHub username to revoke organization membership.",
        };
      }
      const settings = settingsRes.value;
      const res = await fetchFn(
        `${settings.baseUrl}/orgs/${encodeURIComponent(settings.org)}/memberships/${encodeURIComponent(username)}`,
        { method: "DELETE", headers: buildGithubHeaders(settings.token) },
      );
      if (isTransientHttpStatus(res.status)) {
        throw new TransientAdapterError(
          `GitHub membership deletion failed (${res.status})`,
        );
      }
      if (res.ok || res.status === 404) {
        return { mode: "AUTO_API", status: "REVOKED" };
      }
      return {
        mode: "AUTO_API",
        status: "REVOCATION_FAILED",
        errorMessage: `GitHub membership revocation failed with status ${res.status}.`,
      };
    },
  };
}
