import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ValidationError } from "../../shared/errors.ts";
import { httpUrlSchema } from "../../shared/validation.ts";
import type { ConnectorsService } from "./connectors.service.ts";

export const GOOGLE_OAUTH_STATE_COOKIE = "onboarder_gdrive_oauth_state";
const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";

export interface GoogleOAuthClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

const googleOAuthConfigSchema = z.object({
  clientId: z.string().trim().min(1, "Google OAuth clientId is required"),
  clientSecret: z
    .string()
    .trim()
    .min(1, "Google OAuth clientSecret is required"),
  redirectUri: httpUrlSchema("Google OAuth redirectUri must use http or https"),
});

const tokenResponseSchema = z.object({
  refresh_token: z
    .string()
    .min(1, "Google OAuth response did not include refresh_token"),
});

/**
 * Resolves Google OAuth client settings from route deps or stored GOOGLE_DRIVE connector config.
 */
export async function resolveGoogleOAuthConfig(
  connectorsService: ConnectorsService,
  orgId: string,
  override?: GoogleOAuthClientConfig,
): Promise<GoogleOAuthClientConfig> {
  if (override) {
    const parsed = googleOAuthConfigSchema.safeParse(override);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid Google Drive OAuth configuration",
        parsed.error.flatten(),
      );
    }
    return parsed.data;
  }

  const stored = await connectorsService.getDecryptedConnectorConfig(
    orgId,
    "GOOGLE_DRIVE",
  );
  const parsed = googleOAuthConfigSchema.safeParse({
    clientId: stored?.config.publicConfig["clientId"],
    redirectUri: stored?.config.publicConfig["redirectUri"],
    clientSecret: stored?.secrets["clientSecret"],
  });
  if (!parsed.success) {
    throw new ValidationError(
      "Google Drive OAuth client configuration is missing",
      parsed.error.flatten(),
    );
  }
  return parsed.data;
}

/**
 * Builds the Google Drive OAuth2 offline consent URL with CSRF state.
 */
export function buildGoogleDriveAuthUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_DRIVE_SCOPE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return url.toString();
}

/**
 * Verifies the OAuth2 CSRF state token in constant time.
 */
export function verifyOAuthState(
  cookieState: string | undefined,
  queryState: string,
): boolean {
  if (!cookieState || cookieState.length === 0 || queryState.length === 0) {
    return false;
  }
  const cookieBuf = Buffer.from(cookieState, "utf8");
  const queryBuf = Buffer.from(queryState, "utf8");
  if (cookieBuf.length !== queryBuf.length) {
    return false;
  }
  return timingSafeEqual(cookieBuf, queryBuf);
}

/**
 * Exchanges a Google OAuth authorization code for a refresh token using an injectable fetch client.
 */
export async function exchangeGoogleOAuthCode(
  fetchFn: typeof fetch,
  config: GoogleOAuthClientConfig,
  code: string,
): Promise<string> {
  const body = new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code",
  });

  const response = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new ValidationError(
      `Google OAuth token exchange failed with status ${response.status}`,
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch {
    throw new ValidationError("Invalid JSON from Google OAuth token endpoint");
  }

  const parsed = tokenResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new ValidationError(
      "Google OAuth response missing refresh_token",
      parsed.error.flatten(),
    );
  }
  return parsed.data.refresh_token;
}
