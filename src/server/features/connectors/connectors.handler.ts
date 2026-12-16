import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { toErrorResponse, ValidationError } from "../../shared/errors.ts";
import {
  requireSessionRoles,
  type AuthVariables,
} from "../auth/auth.handler.ts";
import type { AuthService } from "../auth/auth.service.ts";
import {
  buildGoogleDriveAuthUrl,
  exchangeGoogleOAuthCode,
  GOOGLE_OAUTH_STATE_COOKIE,
  resolveGoogleOAuthConfig,
  verifyOAuthState,
  type GoogleOAuthClientConfig,
} from "./connectors.oauth.ts";
import { providerCodeParamSchema } from "./connectors.schemas.ts";
import type { ConnectorsService } from "./connectors.service.ts";

export interface ConnectorsRouteDeps {
  authService: AuthService;
  connectorsService: ConnectorsService;
  googleOAuth?: GoogleOAuthClientConfig;
  fetchFn?: typeof fetch;
  secureCookie?: boolean;
}

const oauthCallbackQuerySchema = z.object({
  code: z.string().trim().min(1, "Authorization code is required"),
  state: z.string().trim().min(1, "OAuth state is required"),
});

async function parseJsonPayload(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }
}

/**
 * Registers Admin connector configuration and Google Drive OAuth2 routes (`/api/admin/connectors*`).
 */
export function createConnectorsRoutes(
  deps: ConnectorsRouteDeps,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const secureCookie = deps.secureCookie ?? false;
  const fetchFn = deps.fetchFn ?? fetch;

  router.onError((err) => {
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });

  router.get(
    "/api/admin/connectors",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const items = await deps.connectorsService.listMaskedConfigs(
        c.get("organizationId"),
      );
      return c.json({ items }, 200);
    },
  );

  router.get(
    "/api/admin/connectors/google-drive/oauth/start",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const oauthConfig = await resolveGoogleOAuthConfig(
        deps.connectorsService,
        c.get("organizationId"),
        deps.googleOAuth,
      );
      const state = randomBytes(24).toString("hex");
      const url = buildGoogleDriveAuthUrl(
        oauthConfig.clientId,
        oauthConfig.redirectUri,
        state,
      );
      setCookie(c, GOOGLE_OAUTH_STATE_COOKIE, state, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/api/admin/connectors/google-drive/oauth",
        secure: secureCookie,
        maxAge: 600,
      });
      return c.json({ url, state }, 200);
    },
  );

  router.get(
    "/api/admin/connectors/google-drive/oauth/callback",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const oauthError = c.req.query("error");
      if (oauthError) {
        throw new ValidationError(`Google OAuth error: ${oauthError}`);
      }
      const parsedQuery = oauthCallbackQuerySchema.safeParse({
        code: c.req.query("code"),
        state: c.req.query("state"),
      });
      if (!parsedQuery.success) {
        throw new ValidationError(
          "Invalid Google OAuth callback query",
          parsedQuery.error.flatten(),
        );
      }

      const cookieState = getCookie(c, GOOGLE_OAUTH_STATE_COOKIE);
      if (!verifyOAuthState(cookieState, parsedQuery.data.state)) {
        throw new ValidationError("Invalid or missing OAuth state");
      }

      deleteCookie(c, GOOGLE_OAUTH_STATE_COOKIE, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/api/admin/connectors/google-drive/oauth",
        secure: secureCookie,
      });

      const orgId = c.get("organizationId");
      const oauthConfig = await resolveGoogleOAuthConfig(
        deps.connectorsService,
        orgId,
        deps.googleOAuth,
      );
      const refreshToken = await exchangeGoogleOAuthCode(
        fetchFn,
        oauthConfig,
        parsedQuery.data.code,
      );

      const existing = await deps.connectorsService.getMaskedConfig(
        orgId,
        "GOOGLE_DRIVE",
      );
      const connector = await deps.connectorsService.upsertConnectorConfig(
        orgId,
        "GOOGLE_DRIVE",
        {
          executionMode: "AUTO_API",
          isEnabled: true,
          publicConfig: {
            ...(existing?.publicConfig ?? {}),
            clientId: oauthConfig.clientId,
            redirectUri: oauthConfig.redirectUri,
          },
          secrets: {
            googleRefreshToken: refreshToken,
            clientSecret: oauthConfig.clientSecret,
          },
          keepExistingSecrets: true,
        },
        c.get("authUser").id,
      );

      return c.json({ connector }, 200);
    },
  );

  router.put(
    "/api/admin/connectors/:provider",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const parsedProvider = providerCodeParamSchema.safeParse(
        c.req.param("provider"),
      );
      if (!parsedProvider.success) {
        throw new ValidationError(
          "Invalid connector provider",
          parsedProvider.error.flatten(),
        );
      }
      const body = await parseJsonPayload(c.req.raw);
      const connector = await deps.connectorsService.upsertConnectorConfig(
        c.get("organizationId"),
        parsedProvider.data,
        body,
        c.get("authUser").id,
      );
      return c.json({ connector }, 200);
    },
  );

  return router;
}
