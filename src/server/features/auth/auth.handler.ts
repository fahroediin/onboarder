import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import {
  ForbiddenError,
  toErrorResponse,
  UnauthorizedError,
  ValidationError,
} from "../../shared/errors.ts";
import type { ActorContext, UserRole } from "../../shared/types.ts";
import type { AuthService, PublicUser } from "./auth.service.ts";

export const SESSION_COOKIE_NAME = "onboarder_session";

export interface AuthVariables {
  authUser: PublicUser;
  organizationId: string;
  actor: ActorContext;
  apiKeyId?: string;
}

export interface AuthRouteDeps {
  authService: AuthService;
  secureCookie?: boolean;
}

const loginBodySchema = z.object({
  email: z.string().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

const createApiKeyBodySchema = z.object({
  label: z.string().trim().min(1, "API key label is required").max(100),
});

const apiKeyIdParamSchema = z.string().uuid("API key ID must be a valid UUID");

async function parseJsonBody<TSchema extends z.ZodTypeAny>(
  req: Request,
  schema: TSchema,
  errorMessage: string,
): Promise<z.infer<TSchema>> {
  let rawJson: unknown;
  try {
    rawJson = await req.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }
  const parsed = schema.safeParse(rawJson);
  if (!parsed.success) {
    throw new ValidationError(errorMessage, parsed.error.flatten());
  }
  return parsed.data;
}

/**
 * Enforces an active HTTP-only session cookie and verifies that the user's role is permitted.
 */
export function requireSessionRoles(
  authService: AuthService,
  roles: ReadonlyArray<UserRole>,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (!token) {
      throw new UnauthorizedError("Authentication required");
    }
    const session = await authService.authenticateSession(token);
    if (!roles.includes(session.user.role)) {
      throw new ForbiddenError("Insufficient role permissions");
    }
    c.set("authUser", session.user);
    c.set("organizationId", session.organizationId);
    c.set("actor", session.actor);
    await next();
  };
}

/**
 * Enforces a valid, non-revoked `X-API-Key` header for HRIS webhook requests.
 */
export function requireHrisApiKey(
  authService: AuthService,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const rawKey = c.req.header("x-api-key");
    if (!rawKey) {
      throw new UnauthorizedError("Missing X-API-Key header");
    }
    const verified = await authService.authenticateApiKey(rawKey);
    c.set("organizationId", verified.organizationId);
    c.set("actor", verified.actor);
    c.set("apiKeyId", verified.apiKeyId);
    await next();
  };
}

/**
 * Registers session auth endpoints (`/api/auth/*`) and Admin HRIS API key management (`/api/admin/api-keys*`).
 */
export function createAuthRoutes(
  deps: AuthRouteDeps,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const secureCookie = deps.secureCookie ?? false;

  router.onError((err) => {
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });

  router.post("/api/auth/login", async (c) => {
    const body = await parseJsonBody(
      c.req.raw,
      loginBodySchema,
      "Invalid login payload",
    );
    const result = await deps.authService.login(body.email, body.password);
    setCookie(c, SESSION_COOKIE_NAME, result.token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: secureCookie,
      expires: result.expiresAt,
    });
    return c.json({ user: result.user }, 200);
  });

  router.post("/api/auth/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (token) {
      await deps.authService.logout(token);
    }
    deleteCookie(c, SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      secure: secureCookie,
    });
    return c.json({ status: "ok" }, 200);
  });

  router.get(
    "/api/auth/me",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    (c) => {
      return c.json(
        {
          user: c.get("authUser"),
          organizationId: c.get("organizationId"),
        },
        200,
      );
    },
  );

  router.get(
    "/api/admin/api-keys",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const items = await deps.authService.listApiKeys(c.get("organizationId"));
      return c.json({ items }, 200);
    },
  );

  router.post(
    "/api/admin/api-keys",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const body = await parseJsonBody(
        c.req.raw,
        createApiKeyBodySchema,
        "Invalid API key payload",
      );
      const created = await deps.authService.createApiKey(
        c.get("organizationId"),
        body.label,
        c.get("authUser").id,
      );
      return c.json(created, 201);
    },
  );

  router.delete(
    "/api/admin/api-keys/:id",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const parsedId = apiKeyIdParamSchema.safeParse(c.req.param("id"));
      if (!parsedId.success) {
        throw new ValidationError(
          "Invalid API key ID",
          parsedId.error.flatten(),
        );
      }
      const apiKey = await deps.authService.revokeApiKey(
        c.get("organizationId"),
        parsedId.data,
      );
      return c.json({ apiKey }, 200);
    },
  );

  return router;
}
