import { z } from "zod";
import {
  isTransientHttpStatus,
  readNonEmptyString,
  readResponseJson,
  TransientAdapterError,
  type ProvisionRequest,
  type RevokeRequest,
} from "../port.ts";

const githubIdSchema = z.object({ id: z.number().int().positive() });

export interface GithubSettings {
  baseUrl: string;
  org: string;
  token: string;
  teamIdMap: Map<string, number>;
}

export function buildGithubHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "content-type": "application/json",
    "user-agent": "onboarder",
  };
}

function readTeamIdMap(raw: unknown): Map<string, number> {
  const map = new Map<string, number>();
  if (typeof raw !== "object" || raw === null) {
    return map;
  }
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "number" && Number.isInteger(val) && val > 0) {
      map.set(key, val);
    }
  }
  return map;
}

export function resolveGithubSettings(
  ctx: ProvisionRequest | RevokeRequest,
): { ok: true; value: GithubSettings } | { ok: false; error: string } {
  const cfg = ctx.connectorConfig;
  if (!cfg || !cfg.config.isEnabled) {
    return {
      ok: false,
      error: "GitHub Org connector is not configured or disabled.",
    };
  }
  const org = readNonEmptyString(cfg.config.publicConfig, "org");
  if (!org) {
    return {
      ok: false,
      error: "GitHub Org name (publicConfig.org) is missing.",
    };
  }
  const token = cfg.secrets["githubToken"] ?? cfg.secrets["apiToken"];
  if (!token) {
    return { ok: false, error: "GitHub Org access token is missing." };
  }
  const rawBase =
    readNonEmptyString(cfg.config.publicConfig, "apiBaseUrl") ??
    "https://api.github.com";
  return {
    ok: true,
    value: {
      baseUrl: rawBase.replace(/\/+$/, ""),
      org,
      token,
      teamIdMap: readTeamIdMap(cfg.config.publicConfig["teamIdMap"]),
    },
  };
}

export async function lookupGithubUserId(
  fetchFn: typeof fetch,
  settings: GithubSettings,
  username: string,
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const res = await fetchFn(
    `${settings.baseUrl}/users/${encodeURIComponent(username)}`,
    { method: "GET", headers: buildGithubHeaders(settings.token) },
  );
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(
      `GitHub user lookup failed (${res.status})`,
    );
  }
  if (!res.ok) {
    return {
      ok: false,
      error: `GitHub user '${username}' lookup failed (${res.status}).`,
    };
  }
  const parsed = githubIdSchema.safeParse(await readResponseJson(res));
  if (!parsed.success) {
    return {
      ok: false,
      error: `GitHub user '${username}' response missing valid id.`,
    };
  }
  return { ok: true, id: parsed.data.id };
}

export async function resolveTeamIds(
  fetchFn: typeof fetch,
  settings: GithubSettings,
  teams: ReadonlyArray<string>,
): Promise<number[]> {
  const headers = buildGithubHeaders(settings.token);
  const ids: number[] = [];
  for (const slug of teams) {
    const mapped = settings.teamIdMap.get(slug);
    if (mapped !== undefined) {
      ids.push(mapped);
      continue;
    }
    if (/^\d+$/.test(slug)) {
      ids.push(Number(slug));
      continue;
    }
    const url = `${settings.baseUrl}/orgs/${encodeURIComponent(settings.org)}/teams/${encodeURIComponent(slug)}`;
    const res = await fetchFn(url, { method: "GET", headers });
    if (isTransientHttpStatus(res.status)) {
      throw new TransientAdapterError(
        `GitHub team lookup failed (${res.status})`,
      );
    }
    if (!res.ok) {
      throw new Error(`GitHub team '${slug}' not found (${res.status})`);
    }
    const parsed = githubIdSchema.safeParse(await readResponseJson(res));
    if (!parsed.success) {
      throw new Error(`GitHub team '${slug}' response missing valid id.`);
    }
    ids.push(parsed.data.id);
  }
  return ids;
}

export async function createOrgInvitation(
  fetchFn: typeof fetch,
  settings: GithubSettings,
  inviteeId: number,
  teamIds: number[],
): Promise<{ ok: true; invitationId: number } | { ok: false; error: string }> {
  const res = await fetchFn(
    `${settings.baseUrl}/orgs/${encodeURIComponent(settings.org)}/invitations`,
    {
      method: "POST",
      headers: buildGithubHeaders(settings.token),
      body: JSON.stringify({ invitee_id: inviteeId, team_ids: teamIds }),
    },
  );
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(`GitHub invitation failed (${res.status})`);
  }
  if (!res.ok) {
    return {
      ok: false,
      error: `GitHub org invitation failed with status ${res.status}.`,
    };
  }
  const parsed = githubIdSchema.safeParse(await readResponseJson(res));
  if (!parsed.success) {
    return {
      ok: false,
      error: "GitHub org invitation response missing valid id.",
    };
  }
  return { ok: true, invitationId: parsed.data.id };
}
